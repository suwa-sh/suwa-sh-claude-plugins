'use strict';
// 実行の記録の 2 行式 (traceTree.js の mergeTraceEvents) と、bash の外付けの計装 (d2-common/profiles/bash/trace/d2-trace.bash)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILLS = path.resolve(__dirname, '../../../plugins/distillery2/skills');
const { parseTraceLines, mergeTraceEvents, buildTree } = require(path.join(SKILLS, 'd2-asbuilt/scripts/traceTree'));
const { renderScenario } = require(path.join(SKILLS, 'd2-asbuilt/scripts/renderSequence'));
const { loadProfiles, PROFILES_DIR } = require(path.join(SKILLS, 'd2-common/scripts/lib/profiles'));
const TRACER = path.join(PROFILES_DIR, 'bash/trace/d2-trace.bash');

// --- 2 行式を 1 行式にまとめる ----------------------------------------------

const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';

/** 1 行式の span (完了順に並べる) */
const ONE_LINE = [
  { ts: 't3', ts_end: 't4', seq: 3, seq_end: 4, parent: 2, scenario: 'uc#s', kind: 'call', name: 'price.price_of', meta: { tier: 'facade', layer: 'domain', component: 'price', fn: 'price_of', result: 'ok' } },
  { ts: 't4', ts_end: 't5', seq: 4, seq_end: 5, parent: 2, scenario: 'uc#s', kind: 'db.query', name: 'psql', meta: { sql: 'INSERT INTO orders VALUES (1)', tables: ['orders'], component: 'order_repo', tier: 'facade', result: 'ok' } },
  { ts: 't2', ts_end: 't5', seq: 2, seq_end: 5, parent: 1, scenario: 'uc#s', kind: 'call', name: 'place_order.place_order', meta: { tier: 'facade', layer: 'usecase', component: 'place_order', fn: 'place_order', args: 2, result: 'ok', returned: 'accepted' } },
  { ts: 't1', ts_end: 't6', seq: 1, seq_end: 6, scenario: 'uc#s', kind: 'call', name: 'main.main', meta: { tier: 'facade', layer: 'presentation', component: 'main', fn: 'main', result: 'ok' } },
];

/** 同じ内容の 2 行式 (開始の行は開始順、完了の行は完了順) */
function toTwoLine(spans) {
  const events = [];
  for (const s of spans) {
    const { ts_end, seq_end, meta, ...head } = s;
    const { result, returned, ...startMeta } = meta;
    const endMeta = { result };
    if (returned !== undefined) endMeta.returned = returned;
    events.push({ at: s.seq, order: 0, row: { ev: 'b', ...head, meta: startMeta } });
    events.push({ at: seq_end, order: -1, done: spans.indexOf(s), row: { ev: 'e', seq: s.seq, seq_end, ts_end, meta: endMeta } });
  }
  // 同じ番号では、完了を先に書く (seq_end は「完了した時点で次に振られる番号」)。完了どうしは完了順
  events.sort((a, b) => (a.at - b.at) || (a.order - b.order) || ((a.done ?? 0) - (b.done ?? 0)));
  return events.map((e) => e.row);
}

test('2 行式と 1 行式で同じ内容を書くと、まとめた結果と図が同じになる', () => {
  const one = parseTraceLines(jsonl(ONE_LINE));
  const two = parseTraceLines(jsonl(toTwoLine(ONE_LINE)));
  assert.deepEqual(two, one);
  assert.deepEqual(one, ONE_LINE, 'ev の無い行はそのまま通る');
  assert.equal(renderScenario(two), renderScenario(one));
  assert.match(renderScenario(two), /place_order/);
});

test('完了の行の meta は、開始の行の meta に重なる', () => {
  const [s] = mergeTraceEvents([
    { ev: 'b', seq: 1, scenario: 'uc#s', kind: 'call', name: 'a.f', meta: { tier: 't', fn: 'f', result: 'pending' } },
    { ev: 'e', seq: 1, seq_end: 2, ts_end: 'x', meta: { result: 'ok', rc: 1 } },
  ]);
  assert.deepEqual(s, { seq: 1, scenario: 'uc#s', kind: 'call', name: 'a.f', seq_end: 2, ts_end: 'x', meta: { tier: 't', fn: 'f', result: 'ok', rc: 1 } });
  assert.equal('ev' in s, false);
});

test('完了の行が無い開始は、下で起きた span の最大の番号 + 1 で閉じ、result を exit にする', () => {
  const out = mergeTraceEvents([
    { ev: 'b', seq: 10, scenario: 'uc#s', kind: 'call', name: 'main.main', meta: { tier: 't', component: 'main', fn: 'main' } },
    { ev: 'b', seq: 20, parent: 10, scenario: 'uc#s', kind: 'call', name: 'child.sh', meta: { tier: 't', component: 'child', fn: 'child.sh' } },
    { ev: 'b', seq: 30, parent: 20, scenario: 'uc#s', kind: 'call', name: 'child.work', meta: { tier: 't', component: 'child', fn: 'work' } },
    { ev: 'e', seq: 30, seq_end: 40, meta: { result: 'ok' } },
    { ev: 'b', seq: 50, parent: 10, scenario: 'uc#s', kind: 'call', name: 'repo.save', meta: { tier: 't', component: 'repo', fn: 'save' } },
    { ev: 'e', seq: 50, seq_end: 60, meta: { result: 'ok' } },
    { ev: 'b', seq: 70, parent: 10, scenario: 'uc#s', kind: 'call', name: 'main.fail', meta: { tier: 't', component: 'main', fn: 'fail', result: 'error' } },
  ]);
  const by = Object.fromEntries(out.map((s) => [s.seq, s]));
  assert.deepEqual(out.map((s) => s.seq), [30, 50, 10, 20, 70], '閉じた span は完了順、閉じていない span は末尾に開始順');
  assert.equal(by[20].seq_end, 41, '子プロセスの根は、中の最後の span が終わった所で閉じる');
  assert.equal(by[20].meta.result, 'exit');
  assert.equal(by[10].seq_end, 72, 'exit で終わった入口は、下のすべてが終わった後で閉じる');
  assert.equal(by[70].seq_end, 71);
  assert.equal(by[70].meta.result, 'error', '開始の行に result があれば変えない');
  // 子プロセスの根 (20) は、後から始まった兄弟 (50) と並行に描かれない
  const mmd = renderScenario(out);
  assert.doesNotMatch(mmd, /\bpar\b/);
  assert.ok(mmd.indexOf('work') < mmd.indexOf('save'));
});

test('開始の無い完了の行・番号が重なる開始・b と e 以外の ev は捨て、不正な値は壊さない', () => {
  const out = mergeTraceEvents([
    { ev: 'e', seq: 9, seq_end: 10 },
    { ev: 'b', seq: 1, kind: 'call', name: 'a.f', meta: { tier: 't' } },
    { ev: 'b', seq: 1, kind: 'call', name: 'dup', meta: {} },
    { ev: 'x', seq: 2, kind: 'call', name: 'unknown' },
    null,
    { ev: 'e', seq: 1, seq_end: 2 },
  ]);
  assert.deepEqual(out, [null, { seq: 1, kind: 'call', name: 'a.f', seq_end: 2, meta: { tier: 't' } }]);
  assert.deepEqual(buildTree(out).nodes.map((n) => n.ev.name), ['a.f']);
  // 親子が輪になっていても止まる
  const loop = mergeTraceEvents([{ ev: 'b', seq: 1, parent: 2, kind: 'call', name: 'a' }, { ev: 'b', seq: 2, parent: 1, kind: 'call', name: 'b' }]);
  assert.equal(loop.length, 2);
  assert.ok(loop.every((s) => typeof s.seq_end === 'number'));
});

// --- 組の trace の欄 ---------------------------------------------------------

test('bash の組は外付けの計装のファイルを指し、typescript の組はプロセスの中で書く', () => {
  const profiles = loadProfiles();
  assert.equal(profiles.bash.trace.mode, 'external');
  assert.equal(profiles.bash.trace.min_version, 'bash 5');
  const file = profiles.bash.trace.env.BASH_ENV.replace('{profile_dir}', path.join(PROFILES_DIR, 'bash'));
  assert.equal(file, TRACER);
  assert.ok(fs.existsSync(file), `計装のファイルが無い: ${file}`);
  assert.deepEqual(profiles.typescript.trace, { mode: 'in-process' });
});

// --- bash の外付けの計装 -----------------------------------------------------

/** PATH の bash が 5 以上ならそのパス。無ければ null (その環境では計装が何もしないので、下のテストを skip する) */
function findBash5() {
  const r = spawnSync('bash', ['-c', 'printf "%s %s" "${BASH_VERSINFO[0]}" "$BASH"'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const [major, bin] = r.stdout.split(' ');
  return Number(major) >= 5 ? bin : null;
}
const BASH5 = findBash5();
const skip = BASH5 ? false : 'bash 5 以上が PATH に無い';

const FILES = {
  'facade/bin/run.sh': `#!/usr/bin/env bash
set -euo pipefail
BIN_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
exec "$BIN_DIR/../src/presentation/main.sh" "$@"
`,
  'facade/src/presentation/main.sh': `#!/usr/bin/env bash
set -euo pipefail
SRC_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")/.." && pwd)"
source "$SRC_DIR/domain/price.sh"
source "$SRC_DIR/repository/order_repo.sh"
source "$SRC_DIR/usecase/place_order.sh"

main() {
  local item="\${1:-}" qty="\${2:-}"
  if [ -z "$item" ]; then
    echo "error: item required" >&2
    exit 2
  fi
  place_order "$item" "$qty"
  echo "done item=$item trap=[$(trap -p ERR EXIT)]"
  exit 0
}

main "$@"
`,
  'facade/src/domain/price.sh': `PRICE_READY=0
price_init() { PRICE_READY=1; }
price_init

price_of() {
  case "$1" in
    apple) echo 120 ;;
    pear) echo 200 ;;
    *) return 1 ;;
  esac
}
price_total() { echo $(($1 * $2)); }
price_is_bulk() { [ "$1" -ge 10 ]; }
price_check() {
  local rc=0
  [ "$1" -gt 0 ] || rc=7
  return "$rc"
}
`,
  'facade/src/repository/order_repo.sh': `order_repo_save() {
  printf '%s,%s,%s\\n' "$1" "$2" "$3" | tee -a "$ORDER_FILE" >/dev/null
  psql -X -q -c "INSERT INTO orders (item, qty) VALUES ('$1', $2)"
}
order_repo_count() {
  psql -X -c "SELECT count(*) FROM orders o JOIN items i ON i.id = o.item_id"
}
order_repo_load() { psql -X --file="$1"; }
order_repo_purge() { psql -c "DELETE FROM FAIL_orders"; }
order_repo_long() { psql -c "SELECT '${'x'.repeat(1500)}' AS pad FROM far_table"; }
`,
  'facade/src/usecase/place_order.sh': `place_order() {
  local item="$1" qty="$2" unit total
  unit="$(price_of "$item")"
  total="$(price_total "$unit" "$qty")"
  if price_is_bulk "$qty"; then echo "bulk order"; fi
  [[ "$item" =~ ^(.)(.*)$ ]]
  price_check "$qty" || echo "check rc=$?"
  echo "initial=\${BASH_REMATCH[1]}"
  true | false | true || echo "pipe=\${PIPESTATUS[*]}"
  (cd / && "$SRC_DIR/../../ops/bin/notify.sh" "$item" "$total")
  order_repo_save "$item" "$qty" "$total"
  echo "total=$total ready=$PRICE_READY"
}
`,
  'facade/bin/db.sh': `#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "\${BASH_SOURCE[0]}")/../src/repository/order_repo.sh"
order_repo_count
order_repo_load "$1"
order_repo_purge || echo "purge rc=$?"
order_repo_long >/dev/null
echo "db done"
`,
  // 対象が自分の trap (ERR / EXIT) と IFS を持ち、関数の中で source し、再帰し、最後は set -e で止まる
  'facade/bin/edge.sh': `#!/usr/bin/env bash
set -Eeuo pipefail
trap 'echo "ERR rc=$? cmd=$BASH_COMMAND" >&2' ERR
trap 'echo "EXIT rc=$?"' EXIT
IFS=,
HERE="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/../src/domain/price.sh"
loader() {
  source "$HERE/../src/usecase/late.sh"
  late_fn "$@"
  echo "loaded"
}
fact() {
  local n="$1" sub
  if [ "$n" -le 1 ]; then
    echo 1
    return
  fi
  sub="$(fact $((n - 1)))"
  echo $((n * sub))
}
neg() { ! price_is_bulk 3; }
last() {
  price_is_bulk 3
  return $?
}
loader a b
echo "fact=$(fact 4)"
neg && echo "neg rc=$?"
last || echo "last rc=$?"
list=(x y z)
echo "joined=\${list[*]} args=$#"
price_of durian || echo "unknown rc=$?"
price_check 0
echo "not reached"
`,
  'facade/src/usecase/late.sh': `late_init() { LATE=1; }
late_init
late_fn() { echo "late $# $* $LATE"; }
`,
  'facade/bin/plain.sh': `#!/usr/bin/env bash
echo "traps=[$(trap -p)] flags=$- psql=$(type -t psql)"
`,
  'ops/bin/notify.sh': `#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "\${BASH_SOURCE[0]}")/../src/domain/message.sh"
notify_main() { echo "notify: $(message_format "$1" "$2")" >&2; }
notify_main "$@"
`,
  'ops/src/domain/message.sh': `message_format() { printf '%s=%s' "$1" "$2"; }
`,
  // 偽の psql (sh で動くので計装は入らない)。引数に FAIL があれば失敗する
  'fakebin/psql': `#!/bin/sh
echo "psql $*"
case "$*" in *FAIL*) echo "psql: relation does not exist" >&2; exit 3 ;; esac
`,
  'sql/load.sql': `-- 初期データ
-- 2 行めのコメント
UPDATE items SET stock = stock - 1 WHERE id = 1;
`,
};

function makeTree() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'd2-bash-trace-')));
  for (const [rel, content] of Object.entries(FILES)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
    if (rel.endsWith('.sh') || rel.startsWith('fakebin/')) fs.chmodSync(p, 0o755);
  }
  return root;
}

/** 対象のコマンドを起動する。trace を渡すと計装を付ける */
function runCmd(root, script, args, trace) {
  const env = {
    PATH: [path.join(root, 'fakebin'), path.dirname(BASH5), '/usr/bin', '/bin'].join(path.delimiter),
    HOME: root,
    LANG: 'C',
    ORDER_FILE: path.join(root, `orders-${trace ? 'traced' : 'plain'}.csv`),
  };
  if (trace) Object.assign(env, { BASH_ENV: TRACER, D2_TRACE_TIERS: 'facade=facade,ops=ops', D2_TRACE_SCENARIO: 'place-order#正常に注文する "引用符"', ...trace });
  const r = spawnSync(path.join(root, script), args, { cwd: root, env, encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, error: r.error };
}

/** 計装なし・ありで回し、出力と終了コードが同じことを確かめて、記録を返す */
function runBoth(root, script, args, name, extra = {}) {
  const file = path.join(root, 'traces', `${name}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const plain = runCmd(root, script, args, null);
  const traced = runCmd(root, script, args, { D2_TRACE_FILE: file, ...extra });
  assert.equal(plain.error, undefined);
  assert.deepEqual({ status: traced.status, stdout: traced.stdout, stderr: traced.stderr }, { status: plain.status, stdout: plain.stdout, stderr: plain.stderr }, '計装の有無で出力と終了コードが変わった');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  for (const line of text.split('\n').filter(Boolean)) assert.doesNotThrow(() => JSON.parse(line), `JSON でない行: ${line}`);
  return { plain, raw: text.split('\n').filter(Boolean).map((l) => JSON.parse(l)), spans: parseTraceLines(text) };
}

/** その名前の span (開始順) */
const byName = (spans, name) => spans.filter((s) => s.name === name).sort((a, b) => a.seq - b.seq);
const one = (spans, name) => {
  const hit = byName(spans, name);
  assert.equal(hit.length, 1, `${name} の span は 1 つのはず: ${hit.length}`);
  return hit[0];
};

test('bash: 計装の有無で出力と終了コードが同じ (set -euo pipefail。成功・引数不正の exit・途中の失敗)', { skip }, () => {
  const root = makeTree();
  try {
    const ok = runBoth(root, 'facade/bin/run.sh', ['apple', '3'], 'ok');
    assert.equal(ok.plain.status, 0);
    assert.match(ok.plain.stdout, /initial=a\npipe=0 1 0\n/);
    assert.match(ok.plain.stdout, /total=360 ready=1\ndone item=apple trap=\[\]\n/);
    assert.match(ok.plain.stderr, /notify: apple=360/);
    assert.equal(fs.readFileSync(path.join(root, 'orders-traced.csv'), 'utf8'), fs.readFileSync(path.join(root, 'orders-plain.csv'), 'utf8'));

    const bulk = runBoth(root, 'facade/bin/run.sh', ['pear', '10'], 'bulk');
    assert.match(bulk.plain.stdout, /bulk order/);

    const usage = runBoth(root, 'facade/bin/run.sh', [], 'usage');
    assert.equal(usage.plain.status, 2);
    assert.match(usage.plain.stderr, /item required/);

    // 知らない品目は、$(price_of ...) の失敗で set -e が途中で止める
    const fail = runBoth(root, 'facade/bin/run.sh', ['melon', '1'], 'fail');
    assert.equal(fail.plain.status, 1);
    assert.equal(byName(fail.spans, 'place_order.place_order')[0].meta.result, 'exit', '途中で止まった関数は読み手が閉じる');
    assert.equal(one(fail.spans, 'price.price_of').meta.rc, 1);

    // 数量 0 は price_check が 7 を返す (return "$rc")
    const zero = runBoth(root, 'facade/bin/run.sh', ['apple', '0'], 'zero');
    assert.match(zero.plain.stdout, /check rc=7/);
    assert.equal(one(zero.spans, 'price.price_check').meta.rc, 7);
    assert.equal(one(zero.spans, 'price.price_check').meta.result, 'ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: 記録の親子・ティアとレイヤ・読み込み時の関数・exit で終わった入口・子プロセス・番号の一意', { skip }, () => {
  const root = makeTree();
  try {
    const { raw, spans } = runBoth(root, 'facade/bin/run.sh', ['apple', '3'], 'ok');
    // 番号は数値で、開始の行どうしで重ならない
    const starts = raw.filter((r) => r.ev === 'b');
    assert.ok(starts.length >= 10);
    assert.ok(starts.every((r) => Number.isSafeInteger(r.seq)));
    assert.equal(new Set(starts.map((r) => r.seq)).size, starts.length);
    assert.ok(raw.every((r) => r.ev === 'b' || r.ev === 'e'), '2 行式で書く');
    assert.ok(spans.every((s) => s.scenario === 'place-order#正常に注文する "引用符"'));
    assert.ok(spans.every((s) => s.seq_end > s.seq));

    const parentOf = (s) => spans.find((p) => p.seq === s.parent);
    const runSh = one(spans, 'run.sh');
    const mainSh = one(spans, 'main.sh');
    const main = one(spans, 'main.main');
    const place = one(spans, 'place_order.place_order');
    const priceOf = one(spans, 'price.price_of');
    const total = one(spans, 'price.price_total');
    const bulk = one(spans, 'price.price_is_bulk');
    const notifySh = one(spans, 'notify.sh');
    const notifyMain = one(spans, 'notify.notify_main');
    const format = one(spans, 'message.message_format');
    const save = one(spans, 'order_repo.order_repo_save');

    // スクリプト自身を表す根。exec した先は、元のスクリプトの子になる
    assert.equal(runSh.parent, undefined);
    assert.deepEqual({ tier: runSh.meta.tier, layer: runSh.meta.layer, script: runSh.meta.script, args: runSh.meta.args }, { tier: 'facade', layer: undefined, script: true, args: 2 });
    assert.equal(parentOf(mainSh), runSh);
    assert.equal(mainSh.meta.layer, 'presentation');
    // 親子
    assert.equal(parentOf(main), mainSh);
    assert.equal(parentOf(place), main);
    assert.equal(parentOf(priceOf), place, '$(...) の中で呼んだ関数');
    assert.equal(parentOf(total), place);
    assert.equal(parentOf(bulk), place);
    assert.equal(parentOf(save), place);
    // 子プロセスで起動した別ティアのスクリプト (作業フォルダを変えて起動しても、ティアを引ける)
    assert.equal(parentOf(notifySh), place);
    assert.equal(parentOf(notifyMain), notifySh);
    assert.equal(parentOf(format), notifyMain);
    assert.deepEqual([notifySh.meta.tier, notifyMain.meta.tier, format.meta.tier, format.meta.layer], ['ops', 'ops', 'ops', 'domain']);
    // ティア・レイヤ・部品・関数
    assert.deepEqual(main.meta, { tier: 'facade', layer: 'presentation', component: 'main', fn: 'main', args: 2, result: 'exit' });
    assert.deepEqual(place.meta, { tier: 'facade', layer: 'usecase', component: 'place_order', fn: 'place_order', args: 2, result: 'ok' });
    assert.deepEqual(priceOf.meta, { tier: 'facade', layer: 'domain', component: 'price', fn: 'price_of', args: 1, result: 'ok' });
    assert.equal(save.meta.layer, 'repository');
    assert.equal(place.kind, 'call');
    // 真偽の意味で非 0 を返した関数は、result は ok のまま rc を残す
    assert.deepEqual([bulk.meta.result, bulk.meta.rc], ['ok', 1]);
    // 読み込みの最中に呼ばれた初期化の関数は出ない
    assert.equal(byName(spans, 'price.price_init').length, 0);
    // exit で終わった入口は、読み手が下のすべての後で閉じる
    assert.ok(raw.every((r) => !(r.ev === 'e' && r.seq === main.seq)), 'exit で終わった関数に完了の行は無い');
    assert.ok(main.seq_end > save.seq_end);
    assert.ok(notifySh.seq_end < save.seq, '子プロセスの根は、次の呼び出しの前に閉じる');
    // 計装していないフォルダ (fakebin) と計装そのものの関数は出ない
    assert.ok(spans.every((s) => !/__d2_|^psql\./.test(s.name)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: 関数の中の source・再帰・対象の ERR / EXIT の trap・IFS の変更でも、動きを変えず span を正しく閉じる', { skip }, () => {
  const root = makeTree();
  try {
    const { plain, raw, spans } = runBoth(root, 'facade/bin/edge.sh', ['p', 'q'], 'edge');
    assert.equal(plain.status, 7);
    assert.equal(plain.stdout, 'late 2 a,b 1\nloaded\nfact=24\nneg rc=0\nlast rc=1\njoined=x,y,z args=2\nunknown rc=1\nEXIT rc=7\n');
    assert.match(plain.stderr, /^ERR rc=7 cmd=return "\$rc"\n$/);
    const parentOf = (s) => spans.find((p) => p.seq === s.parent);
    // 関数の中で source しても、source の終わりを関数の出口と取り違えない
    const loader = one(spans, 'edge.loader');
    const late = one(spans, 'late.late_fn');
    assert.equal(raw.filter((r) => r.ev === 'e' && r.seq === loader.seq).length, 1);
    assert.equal(parentOf(late), loader);
    assert.ok(loader.seq_end > late.seq_end);
    assert.equal(byName(spans, 'late.late_init').length, 0);
    // 再帰 ($(...) の中の自分自身) は、深さの分だけ入れ子になる
    const facts = byName(spans, 'edge.fact');
    assert.equal(facts.length, 4);
    assert.deepEqual(facts.map((f) => parentOf(f).name), ['edge.sh', 'edge.fact', 'edge.fact', 'edge.fact']);
    assert.ok(facts.every((f) => f.meta.result === 'ok' && f.meta.rc === undefined));
    // 戻り値: 否定で 0 になった関数は rc なし、return $? は直前の値、set -e で止まる直前の return "$rc" も残る
    assert.equal(one(spans, 'edge.neg').meta.rc, undefined);
    assert.equal(one(spans, 'edge.last').meta.rc, 1);
    assert.deepEqual(byName(spans, 'price.price_is_bulk').map((s) => s.meta.rc), [1, 1]);
    assert.equal(one(spans, 'price.price_check').meta.rc, 7);
    assert.equal(one(spans, 'edge.sh').meta.result, 'exit');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: D2_TRACE_LOAD=1 のときだけ、読み込みの最中に呼ばれた関数を記録する', { skip }, () => {
  const root = makeTree();
  try {
    const { spans } = runBoth(root, 'facade/bin/run.sh', ['apple', '3'], 'load', { D2_TRACE_LOAD: '1' });
    const init = one(spans, 'price.price_init');
    assert.equal(spans.find((p) => p.seq === init.parent).name, 'main.sh');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: 記録から図が出て、入口 → usecase → domain の順になる', { skip }, () => {
  const root = makeTree();
  try {
    const { spans } = runBoth(root, 'facade/bin/run.sh', ['apple', '3'], 'ok');
    const tree = buildTree(spans);
    assert.equal(tree.legacy, false);
    assert.deepEqual(tree.roots.map((n) => n.ev.name), ['run.sh']);
    const mmd = renderScenario(spans, { actor: '運用者' });
    const lines = mmd.split('\n');
    assert.equal(lines[0], 'sequenceDiagram');
    const at = (re) => { const i = lines.findIndex((l) => re.test(l)); assert.ok(i >= 0, `図に ${re} の行が無い:\n${mmd}`); return i; };
    const id = (label) => { const m = lines.map((l) => l.match(new RegExp(`(?:participant|actor) (p\\d+) as ${label}$`))).find(Boolean); assert.ok(m, `参加者 ${label} が無い:\n${mmd}`); return m[1]; };
    const entry = at(new RegExp(`${id('運用者')}->>\\+${id('run')}: run\\.sh$`));
    const mainCall = at(new RegExp(`->>\\+${id('main')}: main$`));
    const usecase = at(new RegExp(`${id('main')}->>\\+${id('place_order')}: place_order$`));
    const domain = at(new RegExp(`${id('place_order')}->>${id('price')}: price_of$`));
    const other = at(new RegExp(`${id('place_order')}->>\\+${id('notify')}: notify\\.sh$`));
    const db = at(new RegExp(`${id('order_repo')}->>${id('DB')}: INSERT orders$`));
    assert.ok(entry < mainCall && mainCall < usecase && usecase < domain && domain < other && other < db, mmd);
    assert.doesNotMatch(mmd, /\bpar\b/, '順に起きた呼び出しを並行に描かない');
    assert.match(mmd, /box transparent facade/);
    assert.match(mmd, /box transparent ops/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: psql の包みが -c と --file の SQL を db.query として記録し、失敗を error にする', { skip }, () => {
  const root = makeTree();
  try {
    const { plain, raw, spans } = runBoth(root, 'facade/bin/db.sh', [path.join(root, 'sql/load.sql')], 'db');
    assert.equal(plain.status, 0);
    assert.match(plain.stdout, /^psql -X -c SELECT count/);
    assert.match(plain.stdout, /purge rc=3\ndb done\n$/);
    assert.match(plain.stderr, /relation does not exist/);
    const q = spans.filter((s) => s.kind === 'db.query');
    assert.equal(q.length, 4);
    const parentName = (s) => spans.find((p) => p.seq === s.parent).name;
    const [count, load, purge, long] = q.sort((a, b) => a.seq - b.seq);
    assert.deepEqual(count.meta, { sql: 'SELECT count(*) FROM orders o JOIN items i ON i.id = o.item_id', tables: ['orders', 'items'], component: 'order_repo', tier: 'facade', layer: 'repository', result: 'ok' });
    assert.equal(parentName(count), 'order_repo.order_repo_count');
    assert.equal(load.meta.sql, 'UPDATE items SET stock = stock - 1 WHERE id = 1;\n', '先頭の行コメントは外す');
    assert.deepEqual(load.meta.tables, ['items']);
    assert.equal(load.meta.file, path.join(root, 'sql/load.sql'));
    assert.deepEqual([purge.meta.result, purge.meta.rc, purge.meta.tables], ['error', 3, ['FAIL_orders']]);
    assert.equal(one(spans, 'order_repo.order_repo_purge').meta.rc, 3);
    // 長い SQL は、1 行が 1024 バイトを超えないよう後ろを切る (同時に書く別プロセスの行と混ざらない長さ)。表は切る前の SQL から拾う
    assert.equal(long.meta.sql_truncated, true);
    assert.match(long.meta.sql, /^SELECT 'x+$/);
    assert.deepEqual(long.meta.tables, ['far_table']);
    assert.equal(count.meta.sql_truncated, undefined);
    assert.ok(raw.every((r) => Buffer.byteLength(JSON.stringify(r)) < 1024));
    const mmd = renderScenario(spans);
    assert.match(mmd, /SELECT orders, items/);
    assert.match(mmd, /DELETE FAIL_orders \(失敗\)/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: D2_TRACE_FILE が無ければ何もしない (trap も関数も足さない)', { skip }, () => {
  const root = makeTree();
  try {
    const plain = runCmd(root, 'facade/bin/plain.sh', [], null);
    const noFile = runCmd(root, 'facade/bin/plain.sh', [], {});
    assert.equal(plain.stdout, 'traps=[] flags=hB psql=file\n');
    assert.deepEqual(noFile, plain);
    // 書き込み先を渡したときは、見える違いは文書に書いたものだけ (functrace の T、DEBUG と RETURN の trap、psql の関数)
    const file = path.join(root, 'plain.jsonl');
    const traced = runCmd(root, 'facade/bin/plain.sh', [], { D2_TRACE_FILE: file });
    assert.match(traced.stdout, /flags=hBT psql=function\n$/);
    assert.match(traced.stdout, /DEBUG/);
    assert.match(traced.stdout, /RETURN/);
    assert.deepEqual(parseTraceLines(fs.readFileSync(file, 'utf8')).map((s) => s.name), ['plain.sh']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bash: 5 未満の bash では何もしない', { skip: skip || (fs.existsSync('/bin/bash') ? false : '/bin/bash が無い') }, (t) => {
  const v = spawnSync('/bin/bash', ['-c', 'printf %s "${BASH_VERSINFO[0]}"'], { encoding: 'utf8' });
  if (Number(v.stdout) >= 5) { t.skip('/bin/bash が 5 以上'); return; }
  const root = makeTree();
  try {
    const file = path.join(root, 'old.jsonl');
    const env = { PATH: '/usr/bin:/bin', BASH_ENV: TRACER, D2_TRACE_FILE: file, D2_TRACE_TIERS: 'facade=facade' };
    const r = spawnSync('/bin/bash', [path.join(root, 'facade/bin/plain.sh')], { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.equal(r.stderr, '');
    assert.match(r.stdout, /^traps=\[\] flags=hB /);
    assert.equal(fs.existsSync(file), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
