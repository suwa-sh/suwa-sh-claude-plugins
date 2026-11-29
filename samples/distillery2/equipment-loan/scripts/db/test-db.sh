#!/usr/bin/env bash
# テスト用の DB を用意する・止める (ADR 0004)。
#   bash scripts/db/test-db.sh prepare  … DB を起こし (起きていなければ)、DATABASE_URL の DB を空にして作り直す
#   bash scripts/db/test-db.sh stop     … DB を止める (起きていなくても exit 0)
# 接続先は DATABASE_URL (例 postgresql://equipment@127.0.0.1:54329/equipment_test)。
# DB は PATH かよく知られた置き場の initdb と pg_ctl で起こす (docker を使わない)。データとログは .tmp/test-db/ (git の管理外)。
set -euo pipefail
# psql の NOTICE (既にある・無いので飛ばした) を出さない
export PGOPTIONS="-c client_min_messages=warning"

cmd="${1:-}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
base="${root}/.tmp/test-db"
data="${base}/data"
log="${base}/postgres.log"

die() {
	echo "test-db: $*" >&2
	exit 1
}

if [[ -z ${DATABASE_URL-} ]]; then
	die "DATABASE_URL が無い (テスト用の DB の接続先を渡す。.distillery/config.yaml の test_db.env)"
fi

# postgresql://<user>@<host>:<port>/<db> の形だけを受け付ける (パスワードは持たない。trust で接続する)
re='^postgres(ql)?://([A-Za-z0-9_]+)@([^:/]+):([0-9]+)/([A-Za-z0-9_]+)$'
if [[ ! ${DATABASE_URL} =~ ${re} ]]; then
	die "DATABASE_URL の形が違う (postgresql://<user>@<host>:<port>/<db> にする)"
fi
user="${BASH_REMATCH[2]}"
host="${BASH_REMATCH[3]}"
port="${BASH_REMATCH[4]}"
db="${BASH_REMATCH[5]}"

# テスト用の接続先にだけ使う: 手元の loopback で、名前が _test で終わる DB だけ
if [[ ${host} != "127.0.0.1" && ${host} != "localhost" ]]; then
	die "テスト用の DB は 127.0.0.1 か localhost だけに作る (host=${host})"
fi
if [[ ${db} != *_test ]]; then
	die "テスト用の DB の名前は _test で終わる (db=${db})"
fi

# PostgreSQL のコマンドを探す: PATH → Homebrew → Debian/Ubuntu の置き場 (版の大きい順)
pgbin() {
	local name="$1" d
	if command -v "${name}" >/dev/null 2>&1; then
		command -v "${name}"
		return 0
	fi
	for d in /opt/homebrew/opt/postgresql@14/bin /opt/homebrew/bin /usr/local/bin $(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -rV); do
		if [[ -x "${d}/${name}" ]]; then
			echo "${d}/${name}"
			return 0
		fi
	done
	die "${name} が見つからない (PostgreSQL 14 以上を入れる)"
}

running() {
	[[ -f "${data}/PG_VERSION" ]] && "$(pgbin pg_ctl)" -D "${data}" status >/dev/null 2>&1
}

prepare() {
	mkdir -p "${base}"
	if [[ ! -f "${data}/PG_VERSION" ]]; then
		"$(pgbin initdb)" -D "${data}" -U "${user}" --auth=trust --encoding=UTF8 --no-locale >"${base}/initdb.log" 2>&1 ||
			die "initdb に失敗した (${base}/initdb.log)"
	fi
	if ! running; then
		# TCP の loopback だけで待ち受ける (unix socket を作らない)
		"$(pgbin pg_ctl)" -D "${data}" -l "${log}" -w -t 60 \
			-o "-p ${port} -h ${host} -c unix_socket_directories=''" start >/dev/null ||
			die "DB を起こせない (${log}。port ${port} を別の DB が使っていないか)"
	fi
	# 1 つの接続 (セッション) の中で、接続先が .tmp/test-db/data のクラスタであることを確かめてから作り直す。
	# 別のクラスタ (別の port・別の写し) を指していたら、消さずに止める。
	# 置き場は、論理のパスと実体のパス (macOS の /tmp と /private/tmp) のどちらでも合えばよい
	local want_real
	want_real="$(cd "${data}" && pwd -P)"
	"$(pgbin psql)" -X -q -v ON_ERROR_STOP=1 -v want="${data}" -v want_real="${want_real}" -v db="${db}" \
		-h "${host}" -p "${port}" -U "${user}" -d postgres >/dev/null <<'SQL' ||
SELECT current_setting('data_directory') IN (:'want', :'want_real') AS same_cluster,
       current_setting('data_directory') AS served \gset
\if :same_cluster
DROP DATABASE IF EXISTS :"db" WITH (FORCE);
CREATE DATABASE :"db";
\else
\warn 'test-db: 接続先は ' :want ' のクラスタでない (置き場 ' :served ')。消さずに止めた'
DO $$ BEGIN RAISE EXCEPTION 'other cluster'; END $$;
\endif
SQL
		die "DB ${db} を作り直せない (接続先 ${host}:${port} が ${data} のクラスタか、DB につながるかを確かめる)"
	echo "test-db: 空の DB ${db} を用意した (port ${port})"
}

stop() {
	if running; then
		"$(pgbin pg_ctl)" -D "${data}" -m fast -w stop >/dev/null || die "DB を止められない"
		echo "test-db: DB を止めた"
	else
		echo "test-db: DB は起きていない"
	fi
}

case "${cmd}" in
prepare) prepare ;;
stop) stop ;;
*) die "使い方: bash scripts/db/test-db.sh prepare|stop" ;;
esac
