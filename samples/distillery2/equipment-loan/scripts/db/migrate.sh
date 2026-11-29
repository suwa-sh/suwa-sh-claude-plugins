#!/usr/bin/env bash
# 移行を流す (ADR 0004)。DATABASE_URL の DB に、まだ流していない移行ファイル (apps/api/migrations/*.sql) を名前の順に psql で流す。
# 1 つのファイルと、その記録 (public.schema_migrations) を 1 つの取引で流す。失敗したら 0 以外で終わり、記録に残さない。
# 何度流しても結果は同じ (流した記録のあるファイルは飛ばす)。
set -euo pipefail
# psql の NOTICE (既にある・無いので飛ばした) を出さない
export PGOPTIONS="-c client_min_messages=warning"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
dir="${root}/apps/api/migrations"

die() {
	echo "migrate: $*" >&2
	exit 1
}

if [[ -z ${DATABASE_URL-} ]]; then
	die "DATABASE_URL が無い (移行を流す DB の接続先を渡す)"
fi

psql_bin="$(command -v psql || true)"
if [[ -z ${psql_bin} ]]; then
	for d in /opt/homebrew/opt/postgresql@14/bin /opt/homebrew/bin /usr/local/bin $(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -rV); do
		if [[ -x "${d}/psql" ]]; then
			psql_bin="${d}/psql"
			break
		fi
	done
fi
[[ -n ${psql_bin} ]] || die "psql が見つからない (PostgreSQL 14 以上を入れる)"

run_psql() {
	"${psql_bin}" -X -q -v ON_ERROR_STOP=1 -d "${DATABASE_URL}" "$@"
}

run_psql -c "CREATE TABLE IF NOT EXISTS public.schema_migrations (version text PRIMARY KEY)" >/dev/null ||
	die "流した記録の表を作れない"
applied="$(run_psql -At -c "SELECT version FROM public.schema_migrations")" || die "流した記録を読めない"

count=0
shopt -s nullglob
files=("${dir}"/*.sql)
for f in "${files[@]}"; do
	name="$(basename "${f}")"
	if [[ ! ${name} =~ ^[0-9]{4}_[a-z0-9_]+\.sql$ ]]; then
		die "移行ファイルの名前が違う: ${name} (<4 桁の連番>_<小文字とアンダースコアの名前>.sql)"
	fi
	if grep -qxF "${name}" <<<"${applied}"; then
		continue
	fi
	run_psql -1 -f "${f}" -c "INSERT INTO public.schema_migrations (version) VALUES ('${name}')" >/dev/null ||
		die "移行に失敗した: ${name}"
	echo "migrate: ${name} を流した"
	count=$((count + 1))
done
echo "migrate: ${count} 件を流した"
