'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SCRIPTS = path.join(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts');
const H = require(path.join(SCRIPTS, 'handoff'));
const { parseYaml } = require(path.join(SCRIPTS, 'lib/yaml'));

function base() {
  return {
    schema_version: 'distillery2.handoff/v1',
    step: 'foundation',
    asks: [
      { id: 'audit-store', kind: 'choice', question: '監査ログの保存先', options: [{ label: 'DB の表', impact: '同じ取引で書ける' }, { label: 'ファイル', impact: '別に回収が要る' }], recommended: 'DB の表', reason: '取引と一緒に残せる' },
      { id: 'headcount', kind: 'unknown_fact', question: '社員数', options: [{ label: '100 人以下', impact: '今の見積もりで足りる' }, { label: '1000 人以上', impact: '性能の見直しが要る' }], recommended: '100 人以下', reason: '要望の「数十人」から' },
      { id: 'seed', kind: 'choice', question: '社員の初期データの入れ方', options: [{ label: '移行スクリプト', impact: '一度だけ' }, { label: '管理画面', impact: 'UC が増える' }], recommended: null, no_recommendation_reason: '要望に手掛かりが無い' },
    ],
    upstream_issues: [
      { id: 'list-entry', target_step: 'requirements', blocking: true, blocking_reason: '直さないと、この段の作業を終えられない', title: '差し戻された申請を開く入口が無い', detail: '自分の申請の一覧が要求に無い。', evidence: '画面の担当の確認', recommended_fix: '自分の申請一覧の UC を足す' },
      { id: 'resp-409', target_step: 'contract', title: '409 が契約に無い', detail: '同じキーの再利用の応答が無い。', evidence: '実装は 409 を返す', recommended_fix: '409 の応答と例を足す' },
    ],
  };
}

function write(dir, name, data) {
  const f = path.join(dir, name);
  fs.writeFileSync(f, JSON.stringify(data));
  return f;
}

test('validate: 正しい引き継ぎファイルは通り、推奨なしは理由があれば受理する', () => {
  assert.deepEqual(H.validate(base()), []);
  const empty = { schema_version: 'distillery2.handoff/v1', step: 'tier', asks: [], upstream_issues: [] };
  assert.deepEqual(H.validate(empty), [], '中身が空の配列はよい');
});

test('validate: 推奨が選択肢に無い・推奨なしで理由が無い・id の重複・戻し先の値の誤り・題名が長いを拒む', () => {
  const d = base();
  d.asks[0].recommended = 'クラウドの保管庫';
  delete d.asks[2].no_recommendation_reason;
  d.asks.push({ ...d.asks[1] });
  d.upstream_issues[1].target_step = 'feedback';
  d.upstream_issues[0].title = 'あ'.repeat(41);
  const errors = H.validate(d).join('\n');
  assert.match(errors, /recommended: 選択肢の label のどれでもない/);
  assert.match(errors, /no_recommendation_reason が要る/);
  assert.match(errors, /id: 重複 headcount/);
  assert.match(errors, /target_step/);
  assert.match(errors, /title/);
});

test('route: 選び方の問いは推奨で決め、事実が分からない問いは auto で人へ・recommend で仮置き、推奨なしは auto で人へ・recommend で進行役が推奨を作る (0.3.0)', () => {
  const auto = H.route(base(), 'auto');
  assert.deepEqual(auto.decide, [{ id: 'audit-store', answer: 'DB の表', provisional: false }]);
  assert.deepEqual(auto.to_human, [{ id: 'headcount', reason: 'unknown_fact', log_id: 'handoff:foundation:headcount' }, { id: 'seed', reason: 'no_recommendation', log_id: 'handoff:foundation:seed' }]);
  const rec = H.route(base(), 'recommend');
  assert.deepEqual(rec.decide.map((x) => [x.id, x.provisional]), [['audit-store', false], ['headcount', true]]);
  assert.deepEqual(rec.to_human, []);
  assert.deepEqual(rec.make_recommendation, [{ id: 'seed', reason: 'no_recommendation', log_id: 'handoff:foundation:seed' }]);
  assert.deepEqual(auto.make_recommendation, []);
  assert.deepEqual(auto.issues.upstream.map((x) => x.id), ['list-entry']);
  assert.deepEqual(auto.issues.in_feature.map((x) => x.id), ['resp-409']);
  assert.throws(() => H.route(base(), 'manual'), /auto か recommend/);
});

test('route: 反証で needs_info が残った指摘を返す', () => {
  const d = base();
  d.refutations = [{ finding: '指摘 1', result: 'accepted', reason: '直した', change: 'UC を足した' }, { finding: '指摘 2', result: 'needs_info', reason: '要望に無い' }];
  assert.deepEqual(H.route(d, 'auto').needs_info, ['指摘 2']);
});

test('file-drafts --run: 前のステップの課題を <run>/issues/ の下書きにし、target_step と互換の kind を書く。二度回しても増えない', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const run = path.join(dir, '.distillery', 'runs', 'submit-expense');
  fs.mkdirSync(run, { recursive: true });
  const f = write(dir, 'contract-20261103.json', { ...base(), step: 'contract' });
  const r1 = H.fileDrafts(f, { ...base(), step: 'contract' }, { run });
  assert.equal(r1.written.length, 2);
  const names = fs.readdirSync(path.join(run, 'issues')).sort();
  assert.equal(names.length, 2);
  assert.ok(names.every((n) => /^\d{8}_\d{6}_contract_contract-20261103_/.test(n)), names.join(','));
  const text = fs.readFileSync(path.join(run, 'issues', names.find((n) => n.includes('list-entry'))), 'utf8');
  const fm = parseYaml(text.match(/^---\n([\s\S]*?)\n---/)[1]);
  assert.equal(fm.kind, 'requirement');
  assert.equal(fm.target_step, 'requirements');
  assert.equal(fm.source, 'handoff:contract');
  assert.match(text, /## 推奨の直し方\n\n自分の申請一覧の UC を足す/);
  const r2 = H.fileDrafts(f, { ...base(), step: 'contract' }, { run });
  assert.equal(r2.written.length, 0);
  assert.equal(r2.skipped.length, 2);
});

test('file-drafts --root: 上流の段は docs/feedback/ に課題ファイルを直接書く (上流への課題は from_uc なし、機能の中への課題は uc を from_uc に写す)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const d0 = base();
  d0.upstream_issues[1].uc = 'submit-expense';
  const f = write(dir, 'foundation-1.json', d0);
  const out = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'file-drafts', f, '--root', dir], { encoding: 'utf8' }));
  assert.equal(out.ok, true);
  assert.equal(out.written.length, 2);
  const fms = out.written.map((p) => parseYaml(fs.readFileSync(p, 'utf8').match(/^---\n([\s\S]*?)\n---/)[1]));
  assert.ok(fms.every((fm) => fm.status === 'open'));
  assert.equal(fms.find((fm) => fm.target_step === 'requirements').from_uc, null);
  assert.equal(fms.find((fm) => fm.target_step === 'contract').from_uc, 'submit-expense');
  assert.ok(out.written.every((p) => p.startsWith(path.join(dir, 'docs', 'feedback'))));
});

test('CLI: validate は不合格で exit 1、--findings は検証役の asks と upstream_issues を読む', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const bad = write(dir, 'bad.json', { schema_version: 'distillery2.handoff/v1', step: 'tier', asks: [{ id: 'x' }], upstream_issues: [] });
  let code = 0;
  try { execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'validate', bad], { encoding: 'utf8' }); } catch (e) { code = e.status; }
  assert.equal(code, 1);
  const findings = write(dir, 'findings.backend-api.json', { findings: [{ id: 'F-1' }], upstream_issues: [base().upstream_issues[1]] });
  const out = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'route', findings, '--findings'], { encoding: 'utf8' }));
  assert.deepEqual(out.issues.in_feature.map((x) => x.id), ['resp-409']);
});

test('--findings: 検証役の問いも振り分け、auto では事実の問いを人へ、recommend では仮置きで決める (差分レビュー)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const findings = write(dir, 'findings.frontend.json', { findings: [], asks: [base().asks[1], base().asks[2]], upstream_issues: [] });
  const auto = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'route', findings, '--findings', '--mode', 'auto'], { encoding: 'utf8' }));
  assert.deepEqual(auto.to_human.map((x) => x.id), ['headcount', 'seed']);
  const rec = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'route', findings, '--findings', '--mode', 'recommend'], { encoding: 'utf8' }));
  assert.deepEqual(rec.decide.map((x) => x.id), ['headcount']);
  assert.deepEqual(rec.to_human.map((x) => x.id), []);
  assert.deepEqual(rec.make_recommendation.map((x) => x.id), ['seed']);
});

test('前のステップの課題は根拠と推奨の直し方が要る (推奨案で進めるモードが直し方を選べるように)', () => {
  const d = base();
  delete d.upstream_issues[0].recommended_fix;
  d.upstream_issues[1].evidence = '';
  const errors = H.validate(d).join('\n');
  assert.match(errors, /recommended_fix/);
  assert.match(errors, /evidence/);
});

test('file-drafts --root: 機能の中を戻し先にする課題に uc が無ければ書かずに exit 1 (scan の振り分けに乗らない課題を作らない。差分レビュー)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const f = write(dir, 'foundation-2.json', base());
  let code = 0;
  try { execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'file-drafts', f, '--root', dir], { encoding: 'utf8' }); } catch (e) { code = e.status; }
  assert.equal(code, 1);
});

test('file-drafts --findings --run: 検証役の前のステップの課題を下書きにする (差分レビュー)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const run = path.join(dir, '.distillery', 'runs', 'submit-expense');
  fs.mkdirSync(run, { recursive: true });
  const findings = write(dir, 'findings.backend-api.json', { findings: [], asks: [], upstream_issues: [base().upstream_issues[1]] });
  const out = JSON.parse(execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'file-drafts', findings, '--findings', '--run', run], { encoding: 'utf8' }));
  assert.equal(out.written.length, 1);
  assert.match(path.basename(out.written[0]), /_verify_/);
});

test('validate: 推奨を書いた問いは理由が要る (差分レビュー)', () => {
  const d = base();
  delete d.asks[0].reason;
  assert.match(H.validate(d).join('\n'), /reason: 推奨があるなら理由が要る/);
});

test('file-drafts --root: uc が UC 一覧に無ければ、どの課題も書かずに exit 1 (3 ラウンド目)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  fs.mkdirSync(path.join(dir, 'docs', 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'requirements', 'use-cases.yaml'), 'use_cases:\n  - slug: submit-expense\n');
  const d = base();
  d.upstream_issues[1].uc = 'submit-expens';
  const f = write(dir, 'foundation-3.json', d);
  let code = 0;
  try { execFileSync(process.execPath, [path.join(SCRIPTS, 'handoff.js'), 'file-drafts', f, '--root', dir], { encoding: 'utf8' }); } catch (e) { code = e.status; }
  assert.equal(code, 1);
  assert.equal(fs.existsSync(path.join(dir, 'docs', 'feedback')), false, '前の課題 (要求への課題) も書かない');
});

test('route: リポの中で回避したプラグインの課題 (workaround) は止めない側 (plugin_noted) に、回避できないものは plugin に振り分ける。workaround は plugin にだけ書ける (0.3.0)', () => {
  const d = base();
  d.upstream_issues.push(
    { id: 'tmpl-lint', target_step: 'plugin', title: '雛形が lint に落ちる', detail: '雛形の関数名が組み込みと重なる。', evidence: 'qlty の high', recommended_fix: '雛形の関数名を変える', workaround: 'リポの写しの関数名を変えた' },
    { id: 'gen-broken', target_step: 'plugin', title: '生成器が落ちる', detail: '生成器が例外で止まる。', evidence: 'exit 1', recommended_fix: '生成器を直す' },
  );
  assert.deepEqual(H.validate(d), []);
  const r = H.route(d, 'recommend');
  assert.deepEqual(r.issues.plugin.map((x) => x.id), ['gen-broken']);
  assert.deepEqual(r.issues.plugin_noted.map((x) => x.id), ['tmpl-lint']);
  const bad = base();
  bad.upstream_issues[0].workaround = '回避した';
  assert.match(H.validate(bad).join('\n'), /workaround: 戻し先が plugin の課題だけ/);
  const blank = base();
  blank.upstream_issues = [{ id: 'p', target_step: 'plugin', title: 'x', detail: 'x', evidence: 'x', recommended_fix: 'x', workaround: '   ' }];
  assert.match(H.validate(blank).join('\n'), /空白だけの回避/);
  assert.deepEqual(H.route(blank, 'recommend').issues.plugin.map((x) => x.id), ['p'], '空白だけの回避は止める側');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const run = path.join(dir, '.distillery', 'runs', 'submit-expense');
  fs.mkdirSync(run, { recursive: true });
  const only = { ...d, upstream_issues: d.upstream_issues.slice(2) };
  const w = H.fileDrafts(write(dir, 'tier.json', only), only, { run });
  assert.equal(w.written.length, 2);
  const names = fs.readdirSync(path.join(run, 'issues'));
  const noted = fs.readFileSync(path.join(run, 'issues', names.find((n) => n.includes('tmpl-lint'))), 'utf8');
  assert.match(noted, /^workaround: true$/m);
  assert.match(noted, /## リポの中での回避\n\nリポの写しの関数名を変えた/);
  const blocking = fs.readFileSync(path.join(run, 'issues', names.find((n) => n.includes('gen-broken'))), 'utf8');
  assert.doesNotMatch(blocking, /workaround/);
});

test('file-drafts --root --skip-noted: 点検で上流の課題と混ざるとき、機能の中でする回避 (workaround) の課題は課題ファイルにせず noted に返す。回避できない課題と上流の課題は書く (0.3.0)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-'));
  const d = { schema_version: 'distillery2.handoff/v1', step: 'precheck', asks: [], upstream_issues: [
    { id: 'adr-gap', target_step: 'decide', blocking: true, blocking_reason: '直さないと、この段の作業を終えられない', title: '時間帯の検証が ADR に無い', detail: 'x', evidence: 'x', recommended_fix: 'x' },
    { id: 'tmpl', target_step: 'plugin', title: '雛形が古い', detail: 'x', evidence: 'x', recommended_fix: 'x', workaround: '機能の中で雛形を直す' },
    { id: 'gen', target_step: 'plugin', title: '生成器が落ちる', detail: 'x', evidence: 'x', recommended_fix: 'x' },
  ] };
  const f = write(dir, 'precheck.json', d);
  const r = H.fileDrafts(f, d, { root: dir, skipNoted: true });
  assert.deepEqual(r.noted, ['tmpl']);
  const files = fs.readdirSync(path.join(dir, 'docs', 'feedback'));
  assert.equal(files.length, 2);
  assert.ok(files.some((n) => n.includes('adr-gap')) && files.some((n) => n.includes('gen')));
  assert.ok(files.every((n) => !fs.readFileSync(path.join(dir, 'docs', 'feedback', n), 'utf8').includes('workaround')), '回避済みの印を残さない');
  const out = JSON.parse(execFileSync('node', [path.join(SCRIPTS, 'handoff.js'), 'file-drafts', f, '--root', fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-')), '--skip-noted'], { encoding: 'utf8' }));
  assert.deepEqual(out.noted, ['tmpl'], 'CLI の --skip-noted');
});

test('validate: 基盤の担当 (step: foundation) の決めたことには convention (基盤の決めごとの文書の見出しの ID か none) が要る。ほかの段は書けない (反証して直す派遣は拒まない)', () => {
  const d = (convention) => ({ id: 'D1', topic: '未実装の入口のふるまい', choice: '終了コード 1', reason: '決定の記録に無い', ...(convention === undefined ? {} : { convention }) });
  const h = (step, convention) => ({ schema_version: 'distillery2.handoff/v1', step, asks: [], upstream_issues: [], decisions: [d(convention)] });
  assert.deepEqual(H.validate(h('foundation', 'F1')), []);
  assert.deepEqual(H.validate(h('foundation', 'none')), []);
  assert.match(H.validate(h('foundation')).join('\n'), /decisions\[0\]\.convention: 基盤の担当の決めたことには要る/);
  assert.match(H.validate(h('foundation', '入口')).join('\n'), /convention/);
  assert.deepEqual(H.validate(h('tier')), []);
  assert.match(H.validate(h('tier', 'F1')).join('\n'), /convention: 基盤の担当だけが書く \(step: tier\)/);
  assert.deepEqual(H.validate(h('refute', 'F1')), []);
});

test('file-drafts --review --postponed: この直しの差分に関わらない指摘を、後回しの印 (postponed: true) を付けた課題ファイルにする。上流の段 (--root) で、戻し先が上流のときだけ', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-postponed-'));
  const dir = path.join(root, '.distillery/reviews/decide/1');
  fs.mkdirSync(dir, { recursive: true });
  const md = path.join(dir, 'round1.md');
  fs.writeFileSync(md, ['### 指摘 1', '- **perspective**: P1', '- **対象**: docs/nfr/nfr-grade.yaml:3', '- **severity**: medium', '- **diff_related**: no', '- **claim**: 性能の根拠が古い', '- **evidence**: 表の値', '- **why_raised**: 影響', '- **suggested_fix**: 根拠を直す', '',
    '### 指摘 2', '- **perspective**: P2', '- **対象**: docs/adr/0002-auth.md', '- **severity**: medium', '- **diff_related**: yes', '- **claim**: 認証の rules が足りない', '- **evidence**: e', '- **why_raised**: w', ''].join('\n'));
  const r = H.main(['file-drafts', md, '--review', '--postponed', '--target', 'decide', '--root', root, '--finding', '1']);
  assert.equal(r.code, 0, JSON.stringify(r.out));
  assert.equal(r.out.written.length, 1);
  const text = fs.readFileSync(r.out.written[0], 'utf8');
  const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(text)[1]);
  assert.equal(fm.postponed, true);
  assert.equal(fm.target_step, 'decide');
  assert.equal(fm.status, 'open');
  assert.match(text, /この直しの差分に関わらない指摘なので、記憶に置いた/);
  // 記憶の置き場に書く (課題の置き場 docs/feedback/ ではない)。結果の notes にも載る
  assert.ok(r.out.written[0].startsWith(path.join(root, '.agents', 'memory', 'upstream-notes')));
  assert.deepEqual(r.out.notes, r.out.written);
  assert.equal(fm.type, 'Upstream Note');
  assert.doesNotMatch(text, /機能を止めたので下書きに残した/);
  // 連鎖の深さには数えない (--chain-from を渡しても書かない)
  fs.mkdirSync(path.join(root, 'docs/feedback'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/feedback/cause.md'), '---\nkind: rule\ntarget_step: decide\ntitle: 元の課題\nchain: root-x\nchain_depth: 3\n---\n\n本文\n');
  const md2 = path.join(dir, 'round2.md');
  fs.writeFileSync(md2, `${fs.readFileSync(md, 'utf8')}\n(2 ラウンド目)\n`);
  const chained = H.main(['file-drafts', md2, '--review', '--postponed', '--target', 'requirements', '--root', root, '--finding', '2', '--chain-from', path.join(root, 'docs/feedback/cause.md')]);
  const cfm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(chained.out.written[0], 'utf8'))[1]);
  assert.deepEqual([cfm.postponed, 'chain' in cfm, 'chain_depth' in cfm], [true, false, false]);
  // 印の無い今までの形は変わらない
  const plain = H.main(['file-drafts', md, '--review', '--target', 'foundation', '--root', root, '--finding', '2']);
  assert.equal('postponed' in parseYaml(/^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(plain.out.written[0], 'utf8'))[1]), false);
  // 機能の中 (--run) と、機能の中を戻し先にする指摘は、後回しにできない
  assert.throws(() => H.main(['file-drafts', md, '--review', '--postponed', '--target', 'decide', '--run', path.join(root, '.distillery/runs/x')]), /--postponed は上流の段/);
  assert.throws(() => H.main(['file-drafts', md, '--review', '--postponed', '--target', 'contract', '--root', root, '--uc', 'x']), /--postponed は上流の段/);
  assert.throws(() => H.main(['file-drafts', path.join(root, 'h.yaml'), '--postponed', '--root', root]), /--postponed は --review/);
});

test('blocking: 前の段への課題は止めるかを必ず書く。false は置いた前提が要り、記憶に置いて止めない', () => {
  const base = { schema_version: 'distillery2.handoff/v1', step: 'tier', asks: [], upstream_issues: [] };
  const issue = (extra) => ({ id: 'gap', target_step: 'decide', title: '時刻の丸めが決定に無い', detail: 'd', evidence: 'e', recommended_fix: 'f', ...extra });
  assert.match(H.validate({ ...base, upstream_issues: [issue({})] }).join('\n'), /blocking: 戻し先が decide の課題には要る \(判定は handoff\.md「止める課題と、記憶に置く指摘」\)/);
  assert.match(H.validate({ ...base, upstream_issues: [issue({ blocking: false })] }).join('\n'), /assumption: blocking が false なら要る/);
  assert.match(H.validate({ ...base, upstream_issues: [issue({ blocking: true })] }).join('\n'), /blocking_reason: blocking が true なら要る/);
  assert.match(H.validate({ ...base, upstream_issues: [{ ...issue({ blocking: false, assumption: 'a' }), target_step: 'contract' }] }).join('\n'), /blocking: 戻し先が要求・決定・基盤の課題だけに書く/);
  const data = { ...base, upstream_issues: [issue({ blocking: false, assumption: '分の単位に切り捨てる前提で作った' }), { ...issue({ blocking: true, blocking_reason: '契約の項目が決まらない' }), id: 'hard', title: '認可の単位が決定に無い' }] };
  assert.deepEqual(H.validate(data), []);
  const routed = H.route(data, 'auto');
  assert.deepEqual(routed.issues.upstream.map((u) => u.id), ['hard']);
  assert.deepEqual(routed.issues.upstream_noted.map((u) => u.id), ['gap']);
  // 機能の中 (--run) でも、記憶に置く指摘はリポの記憶の置き場に書く。止める課題は下書きのまま
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-note-'));
  const run = path.join(root, '.distillery', 'runs', 'book-room');
  fs.mkdirSync(run, { recursive: true });
  fs.mkdirSync(path.join(root, '.agents', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agents', 'memory', 'index.md'), '# メモリー\n\n## 必要なときに読む\n- CI が失敗したとき: x\n');
  const f = path.join(root, 'tier.json');
  fs.writeFileSync(f, JSON.stringify(data));
  const r = H.fileDrafts(f, data, { run });
  assert.equal(r.notes.length, 1);
  assert.ok(r.notes[0].startsWith(path.join(root, '.agents', 'memory', 'upstream-notes')));
  const note = fs.readFileSync(r.notes[0], 'utf8');
  const fm = parseYaml(/^---\n([\s\S]*?)\n---/.exec(note)[1]);
  assert.deepEqual([fm.type, fm.postponed, fm.from_uc, fm.target_step], ['Upstream Note', true, 'book-room', 'decide']);
  assert.match(note, /## 置いた前提\n\n分の単位に切り捨てる前提で作った/);
  // written は書いた全件 (記憶に置いた指摘も含む)。止める課題は機能の下書きに残る
  assert.equal(r.written.length, 2);
  const hard = r.written.filter((p) => !r.notes.includes(p));
  assert.ok(hard[0].startsWith(path.join(run, 'issues')));
  assert.match(fs.readFileSync(hard[0], 'utf8'), /## 直さないと作れないもの\n\n契約の項目が決まらない/);
  // 記憶の入口に、置き場への 1 行を 1 回だけ足す
  const index = fs.readFileSync(path.join(root, '.agents', 'memory', 'index.md'), 'utf8');
  assert.equal(index.split('(upstream-notes/)').length, 2);
  // 同じ指摘を 2 度書かない
  assert.equal(H.fileDrafts(f, data, { run }).notes.length, 0);
  // 担当は postponed を書けない (止める理由を書いた課題が、記憶へ送られない)
  assert.match(H.validate({ ...base, upstream_issues: [{ ...issue({ blocking: true, blocking_reason: 'r' }), postponed: true }] }).join('\n'), /postponed: 担当は書かない/);
});

test('記憶に置いた指摘と同じ題名でも、止める課題 (blocking: true) は捨てずに課題にする。別の機能の同じ名前の引き継ぎ・同じ ID の指摘も取り違えない', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-promote-'));
  const mk = (slug) => { const r = path.join(root, '.distillery', 'runs', slug); fs.mkdirSync(path.join(r, 'attempt-1'), { recursive: true }); return r; };
  const issue = (extra) => ({ id: 'U1', target_step: 'decide', title: '時刻の丸め', detail: 'd', evidence: 'e', recommended_fix: 'f', ...extra });
  const hand = (issues) => ({ schema_version: 'distillery2.handoff/v1', step: 'tier', asks: [], upstream_issues: issues });
  const runA = mk('alpha');
  const fa = path.join(runA, 'attempt-1', 'findings.api.json');
  const soft = hand([issue({ blocking: false, assumption: '分に切り捨てる' })]);
  fs.writeFileSync(fa, JSON.stringify(soft));
  assert.equal(H.fileDrafts(fa, soft, { run: runA }).notes.length, 1);
  // 後の担当が、同じ題名を「直さないと進めない」と書いた: 記憶との重なりで捨てない
  const fb = path.join(runA, 'attempt-1', 'tier.json');
  const hard = hand([issue({ blocking: true, blocking_reason: '秒の値が契約の例に要る' })]);
  fs.writeFileSync(fb, JSON.stringify(hard));
  const promoted = H.fileDrafts(fb, hard, { run: runA });
  assert.deepEqual([promoted.written.length, promoted.notes.length, promoted.duplicates.length], [1, 0, 0]);
  assert.ok(promoted.written[0].startsWith(path.join(runA, 'issues')));
  // 取って代わられた古い指摘 (置いた前提) は消す (残すと、直した後も次の担当が古い前提で作る)
  assert.equal(promoted.superseded.length, 1);
  assert.equal(fs.readdirSync(path.join(root, '.agents', 'memory', 'upstream-notes')).length, 0);
  // 課題の置き場の古い形 (postponed: true) の指摘と同じ題名でも、止める課題は捨てずに課題にし、古い指摘を消す
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-promote-old-'));
  fs.mkdirSync(path.join(root2, 'docs', 'feedback'), { recursive: true });
  fs.writeFileSync(path.join(root2, 'docs', 'feedback', 'old.md'), '---\nkind: rule\ntarget_step: decide\ntitle: 時刻の丸め\npostponed: true\n---\n\n本文\n');
  const fo = path.join(root2, 'decide.json');
  fs.writeFileSync(fo, JSON.stringify(hard));
  const old = H.fileDrafts(fo, hard, { root: root2 });
  assert.deepEqual([old.written.length, old.duplicates.length, old.superseded], [1, 0, ['docs/feedback/old.md']]);
  // 同じ場所の引き継ぎファイルを、同じ ID・違う題名に書き直した指摘は、別の指摘として記憶に置く (名前の重なりで捨てない)
  const again = hand([issue({ title: '締めの時刻', blocking: false, assumption: '17 時' })]);
  fs.writeFileSync(fa, JSON.stringify(again));
  assert.deepEqual([H.fileDrafts(fa, again, { run: runA }).notes.length, H.fileDrafts(fa, again, { run: runA }).skipped.length], [1, 1]);
  // 別の機能の、同じ名前の引き継ぎファイル・同じ ID・違う題名の指摘は、別の指摘として記憶に置く
  const runB = mk('beta');
  const fc = path.join(runB, 'attempt-1', 'findings.api.json');
  const other = hand([issue({ title: '一覧の並び順', blocking: false, assumption: '新しい順' })]);
  fs.writeFileSync(fc, JSON.stringify(other));
  const second = H.fileDrafts(fc, other, { run: runB });
  assert.deepEqual([second.notes.length, second.skipped.length], [1, 0]);
  assert.equal(fs.readdirSync(path.join(root, '.agents', 'memory', 'upstream-notes')).length, 2);
});

test('同じ入力・同じ ID でも、題名が違えば別の指摘として記憶に置く (前の指摘が残っていても捨てない・上書きしない)。レビューの指摘は、切り詰めた題名が同じでも 1 件ずつ', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-same-id-'));
  const f = path.join(root, '.distillery', 'handoff', 'precheck-beta-api.json');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const hand = (title, assumption) => ({ schema_version: 'distillery2.handoff/v1', step: 'precheck', asks: [], upstream_issues: [{ id: 'U1', target_step: 'decide', title, detail: 'd', evidence: 'e', recommended_fix: 'f', blocking: false, assumption }] });
  const a = hand('時刻の丸め', '分に切り捨てる');
  fs.writeFileSync(f, JSON.stringify(a));
  const first = H.fileDrafts(f, a, { root });
  // 同じ場所の引き継ぎファイルを書き直した、同じ ID の別の指摘 (前の指摘は残っている。同じ秒に書いても上書きしない)
  const b = hand('時間帯の扱い', '日本時間で持つ');
  fs.writeFileSync(f, JSON.stringify(b));
  const second = H.fileDrafts(f, b, { root });
  assert.deepEqual([first.notes.length, second.notes.length, second.skipped.length], [1, 1, 0]);
  assert.notEqual(first.notes[0], second.notes[0]);
  assert.match(fs.readFileSync(first.notes[0], 'utf8'), /分に切り捨てる/);
  assert.match(fs.readFileSync(second.notes[0], 'utf8'), /日本時間で持つ/);
  // 同じ指摘の回し直しは書かない (名前の重なりか、題名の重なりで飛ばす)
  const rerun = H.fileDrafts(f, b, { root });
  assert.deepEqual([rerun.notes.length, rerun.skipped.length + rerun.duplicates.length], [0, 1]);
  assert.equal(fs.readdirSync(path.join(root, '.agents', 'memory', 'upstream-notes')).length, 2);
  // レビュー: claim の先頭が同じ 2 つの指摘を、2 件とも記憶に置く
  const dir = path.join(root, '.distillery/reviews/decide/1');
  fs.mkdirSync(dir, { recursive: true });
  const md = path.join(dir, 'round1.md');
  const common = '決定の記録に、値の単位と丸め方と既定の扱いが書かれておらず、実装が分かれる。対象は';
  fs.writeFileSync(md, ['### 指摘 1', '- **対象**: docs/nfr/a.yaml:1', '- **severity**: medium', '- **diff_related**: no', `- **claim**: ${common} currency`, '- **evidence**: e', '',
    '### 指摘 2', '- **対象**: docs/nfr/b.yaml:1', '- **severity**: medium', '- **diff_related**: no', `- **claim**: ${common} timezone`, '- **evidence**: e', ''].join('\n'));
  const r = H.main(['file-drafts', md, '--review', '--postponed', '--target', 'decide', '--root', root, '--finding', '1', '--finding', '2']);
  assert.deepEqual([r.out.notes.length, r.out.duplicates.length], [2, 0], JSON.stringify(r.out));
});

test('記憶の置き場が .gitignore で無視されているリポでは、記憶に置く指摘を書いた所で止まる (commit に入らない指摘を黙って作らない)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-ignored-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  fs.writeFileSync(path.join(root, '.gitignore'), '.agents/memory/upstream-notes/\n');
  const data = { schema_version: 'distillery2.handoff/v1', step: 'precheck', asks: [], upstream_issues: [{ id: 'U1', target_step: 'decide', title: '時刻の丸め', detail: 'd', evidence: 'e', recommended_fix: 'f', blocking: false, assumption: 'a' }] };
  const f = path.join(root, 'h.json');
  fs.writeFileSync(f, JSON.stringify(data));
  assert.throws(() => H.fileDrafts(f, data, { root }), /git に無視される場所にある/);
});

test('file-drafts --review --non-blocking: 直さなくても今の段を終えられる指摘は、重さに関わらず記憶に置く (機能の中でも)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-nb-'));
  const dir = path.join(root, '.distillery/runs/book-room/reviews/implementation-api/1');
  fs.mkdirSync(dir, { recursive: true });
  const md = path.join(dir, 'round1.md');
  fs.writeFileSync(md, ['### 指摘 1', '- **perspective**: P1', '- **対象**: docs/adr/0003-db.md', '- **severity**: high', '- **claim**: 持ち時間が決定に無い', '- **evidence**: e', '- **why_raised**: w', '- **suggested_fix**: 決定に足す', ''].join('\n'));
  const nb = ['file-drafts', md, '--review', '--non-blocking', '--target', 'decide', '--run', path.join(root, '.distillery/runs/book-room'), '--finding', '1'];
  // 置いた前提が無ければ拒む (直し方の案だけでは、次の担当が当面どう作るかが決まらない)
  assert.throws(() => H.main(nb), /--non-blocking には --assumption-file/);
  const af = path.join(root, 'assumption.txt');
  fs.writeFileSync(af, '持ち時間は 5 秒の前提で作った\n');
  assert.throws(() => H.main([...nb.slice(0, -2), '--assumption-file', af]), /--finding を 1 つだけ/);
  const r = H.main([...nb, '--assumption-file', af]);
  assert.equal(r.code, 0, JSON.stringify(r.out));
  assert.ok(r.out.notes[0].startsWith(path.join(root, '.agents', 'memory', 'upstream-notes')));
  assert.match(fs.readFileSync(r.out.notes[0], 'utf8'), /直さなくても今の段の作業を終えられる指摘なので、記憶に置いた/);
  assert.match(fs.readFileSync(r.out.notes[0], 'utf8'), /## 置いた前提\n\n持ち時間は 5 秒の前提で作った/);
  assert.throws(() => H.main(['file-drafts', md, '--review', '--non-blocking', '--target', 'contract', '--run', path.join(root, '.distillery/runs/book-room')]), /--non-blocking は --review と一緒に、前の段/);
});

test('file-drafts --review --postponed: 重さが high / critical の指摘と、重さの読めない指摘は後回しにできない (番号の取り違えで、重い指摘が次の機能まで扱われなくなるのを防ぐ)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-handoff-postponed-heavy-'));
  const dir = path.join(root, '.distillery/reviews/decide/1');
  fs.mkdirSync(dir, { recursive: true });
  const md = path.join(dir, 'round1.md');
  const finding = (n, sev) => [`### 指摘 ${n}`, '- **perspective**: P1', '- **対象**: docs/adr/0001-a.md', ...(sev ? [`- **severity**: ${sev}`] : []), '- **diff_related**: no', `- **claim**: 指摘 ${n} の中身`, '- **evidence**: e', '- **why_raised**: w', ''];
  fs.writeFileSync(md, [...finding(1, 'high'), ...finding(2, 'critical'), ...finding(3, null), ...finding(4, 'low')].join('\n'));
  const postpone = (...nos) => H.main(['file-drafts', md, '--review', '--postponed', '--target', 'decide', '--root', root, ...nos.flatMap((n) => ['--finding', String(n)])]);
  assert.throws(() => postpone(1), /--postponed を付けられない指摘がある.*1 \(high\)/);
  assert.throws(() => postpone(2, 4), /2 \(critical\)/);
  assert.throws(() => postpone(3), /3 \(severity なし\)/);
  assert.throws(() => postpone(), /1 \(high\), 2 \(critical\), 3 \(severity なし\)/, '番号を絞らないときも、全件を確かめる');
  assert.equal(fs.existsSync(path.join(root, 'docs/feedback')), false, '拒んだときは、課題ファイルを書かない');
  assert.equal(postpone(4).code, 0);
  // 印を付けない今までの形は、重さで拒まない
  assert.equal(H.main(['file-drafts', md, '--review', '--target', 'decide', '--root', root, '--finding', '1']).code, 0);
});
