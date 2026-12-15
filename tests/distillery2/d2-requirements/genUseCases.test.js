'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPTS = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-requirements/scripts');
const FIX = path.join(__dirname, 'fixtures');
const { ucId, generate } = require(path.join(SCRIPTS, 'genUseCases'));
const { parseYaml } = require(path.resolve(SCRIPTS, '../../d2-common/scripts/lib/yaml'));

const reqData = parseYaml(fs.readFileSync(path.join(FIX, 'requirements-pass.yaml'), 'utf8'));
const bucText = fs.readFileSync(path.join(FIX, 'BUC.tsv'), 'utf8');

const LOAN = '348d7250'; // Python 生成式で確認済み: ["貸出業務","書籍を貸し出すフロー","貸出を登録する"]

test('ucId は state-schema.md の生成式と一致する (NFC + canonical JSON)', () => {
  assert.equal(ucId(['貸出業務', '書籍を貸し出すフロー', '貸出を登録する']), LOAN);
  assert.equal(ucId(['貸出業務', '書籍を返却するフロー', '返却を登録する']), '22140691');
});

test('generate は UC を決定論的に導出する', () => {
  const a = generate(reqData, bucText, new Map());
  const b = generate(reqData, bucText, new Map());
  assert.deepEqual(a, b);
  assert.equal(a.use_cases.length, 3); // UC 空行 (システムを使わない作業) は除外
  const byUc = Object.fromEntries(a.use_cases.map(u => [u.uc, u]));
  assert.equal(byUc['貸出を登録する'].uc_id, LOAN);
});

test('slug は暫定 uc-<id> で一意', () => {
  const doc = generate(reqData, bucText, new Map());
  const slugs = doc.use_cases.map(u => u.slug);
  assert.equal(new Set(slugs).size, slugs.length, 'slug が重複');
  assert.ok(doc.use_cases.every(u => u.slug === `uc-${u.uc_id}`));
});

test('再生成では残る機能の順を保ち、新しい機能は RDRA の順で末尾に足す', () => {
  const [first, second, third] = generate(reqData, bucText, new Map()).use_cases;
  const existing = new Map([[third.uc_id, third], ['deleted', { uc_id: 'deleted' }], [first.uc_id, first]]);
  const rebuilt = generate(reqData, bucText, existing);
  assert.deepEqual(rebuilt.use_cases.map((uc) => uc.uc_id), [third.uc_id, first.uc_id, second.uc_id]);
  assert.deepEqual(generate(reqData, bucText, new Map()).use_cases.map((uc) => uc.uc_id),
    [first.uc_id, second.uc_id, third.uc_id]);
});

test('spec_ids はフロー単位で推定される', () => {
  const byUc = Object.fromEntries(generate(reqData, bucText, new Map()).use_cases.map(u => [u.uc, u]));
  // 貸出フローの 2 SPEC が当たる (buc target "書籍を貸し出す")
  assert.deepEqual(byUc['貸出を登録する'].spec_ids, ['SPEC-001-01', 'SPEC-001-02']);
  // 対応する SPEC が無いフローは空
  assert.deepEqual(byUc['返却を登録する'].spec_ids, []);
});

test('actors と tiers_hint を導出する', () => {
  const byUc = Object.fromEntries(generate(reqData, bucText, new Map()).use_cases.map(u => [u.uc, u]));
  assert.deepEqual(byUc['貸出を登録する'].actors, ['司書']);
  assert.deepEqual(byUc['貸出を登録する'].tiers_hint, ['frontend', 'backend']); // 画面あり
  assert.deepEqual(byUc['リマインドを送信する'].actors, ['タイマー']);
  assert.deepEqual(byUc['リマインドを送信する'].tiers_hint, ['backend', 'worker']); // タイマー
});

test('tiers_hint は引き継がず、毎回 RDRA から決め直す (「画面」の行を直したら見込みも変わる)', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01', 'SPEC-001-02'], status: 'in_progress', tiers_hint: ['backend'] }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.deepEqual(byUc['貸出を登録する'].tiers_hint, ['frontend', 'backend']);
});

test('既存 use-cases の slug/status を uc_id で引き継ぐ', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01', 'SPEC-001-02'], status: 'in_progress' }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.equal(byUc['貸出を登録する'].slug, 'register-a-loan');
  assert.equal(byUc['貸出を登録する'].status, 'in_progress');
  // 既存 spec_ids が推定候補を網羅していれば追加はなく spec_ids_added は付かない
  assert.deepEqual(byUc['貸出を登録する'].spec_ids, ['SPEC-001-01', 'SPEC-001-02']);
  assert.ok(!('spec_ids_added' in byUc['貸出を登録する']));
});

test('既存 use-cases の tiers (contract 段階で書き戻した関与ティア) を引き継ぐ。無い UC には足さない (0.1.27 実走 K8)', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01', 'SPEC-001-02'], status: 'done', tiers: ['frontend', 'backend-api'] }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.deepEqual(byUc['貸出を登録する'].tiers, ['frontend', 'backend-api']);
  const other = Object.values(byUc).find(u => u.uc !== '貸出を登録する');
  assert.ok(other && !('tiers' in other), '既存に無ければキーごと出さない');
});

test('既存 use-cases の no_spec_reason (blocked の理由) を引き継ぐ (再生成で消えて validate が落ちていた。0.1.16)', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: [], status: 'blocked', no_spec_reason: '要求に無い (テスト)' }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.equal(byUc['貸出を登録する'].no_spec_reason, '要求に無い (テスト)');
  assert.equal(byUc['貸出を登録する'].status, 'blocked');
  // 既存に無ければキーごと出さない
  const other = Object.values(byUc).find(u => u.uc !== '貸出を登録する');
  assert.ok(other && !('no_spec_reason' in other), '既存に無ければキーごと出さない');
  // blocked の UC に新しい候補が付いても spec_ids には入れない (理由と両立しない)。候補は spec_ids_added にだけ出て validate を通る (Codex 0.1.16 指摘 2)
  const loan = byUc['貸出を登録する'];
  assert.deepEqual(loan.spec_ids, [], 'spec_ids は空のまま');
  assert.ok(Array.isArray(loan.spec_ids_added) && loan.spec_ids_added.length > 0, '候補は spec_ids_added に出る');
  assert.equal(loan.status, 'blocked'); assert.equal(loan.no_spec_reason, '要求に無い (テスト)');
});

test('spec_ids は既存値と新推定候補の和集合になり、追加分を spec_ids_added に記録する', () => {
  // LLM が SPEC-001-01 だけに絞った後、フローに SPEC-001-02 が新たに紐づいた状況を再現
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01'], status: 'planned' }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  const uc = byUc['貸出を登録する'];
  assert.deepEqual(uc.spec_ids, ['SPEC-001-01', 'SPEC-001-02'], '和集合 (sorted/unique)');
  assert.deepEqual(uc.spec_ids_added, ['SPEC-001-02'], '新規に増えた候補だけを記録');
});

test('spec_ids_rejected の SPEC は再生成で spec_ids へ戻らない', () => {
  // LLM が SPEC-001-02 を却下 (spec_ids から外し spec_ids_rejected へ移動) した状況を再現
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01'], spec_ids_rejected: ['SPEC-001-02'], status: 'planned' }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  const uc = byUc['貸出を登録する'];
  assert.deepEqual(uc.spec_ids, ['SPEC-001-01'], '却下済み候補は spec_ids へ戻らない');
  assert.deepEqual(uc.spec_ids_rejected, ['SPEC-001-02'], 'spec_ids_rejected は uc_id で引き継ぐ');
  assert.ok(!('spec_ids_added' in uc), '却下済みは新規候補にならない');
});

test('新規 UC は空の spec_ids_rejected を持つ (LLM が却下 id を移す置き場)', () => {
  const byUc = Object.fromEntries(generate(reqData, bucText, new Map()).use_cases.map(u => [u.uc, u]));
  assert.deepEqual(byUc['貸出を登録する'].spec_ids_rejected, []);
});

const { stringifyYaml } = require(path.resolve(SCRIPTS, '../../d2-common/scripts/lib/yaml'));

/** spec_ids が空の UC は no_spec_reason + status: blocked にして validate を通す (指摘2 の逃げ道)。 */
function fillEmpties(doc) {
  for (const uc of doc.use_cases) {
    if (!uc.spec_ids.length) { uc.no_spec_reason = '対応 SPEC が未確定 (テスト)'; uc.status = 'blocked'; }
  }
  return doc;
}

test('spec_ids を埋めた (または no_spec_reason を書いた) 生成物は validateUseCases.js を通る', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2uc-'));
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(fillEmpties(generate(reqData, bucText, new Map()))) + '\n');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'validateUseCases.js'), path.join(dir, 'use-cases.yaml')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('spec_ids が空のままの生成物は validateUseCases.js で FAIL する (指摘2)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2uc-'));
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  fs.writeFileSync(path.join(dir, 'use-cases.yaml'), stringifyYaml(generate(reqData, bucText, new Map())) + '\n');
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'validateUseCases.js'), path.join(dir, 'use-cases.yaml')], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /spec_ids が空/);
});

test('genUseCases は spec_ids が空の UC を警告に列挙する (指摘2)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2uc-'));
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  fs.copyFileSync(path.join(FIX, 'BUC.tsv'), path.join(dir, 'BUC.tsv'));
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'genUseCases.js'), path.join(dir, 'requirements.yaml'), path.join(dir, 'BUC.tsv'), path.join(dir, 'use-cases.yaml')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /spec_ids が空の UC/);
});

test('壊れた既存 use-cases.yaml があると genUseCases は上書きせず exit 2 / --force-rebuild で作り直す (指摘7)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2uc-'));
  fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
  fs.copyFileSync(path.join(FIX, 'BUC.tsv'), path.join(dir, 'BUC.tsv'));
  const out = path.join(dir, 'use-cases.yaml');
  const broken = 'version: "1.0"\nuse_cases: broken-not-a-list\n'; // use_cases が配列にならない構文誤り
  fs.writeFileSync(out, broken);
  const args = [path.join(SCRIPTS, 'genUseCases.js'), path.join(dir, 'requirements.yaml'), path.join(dir, 'BUC.tsv'), out];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /解析に失敗/);
  assert.equal(fs.readFileSync(out, 'utf8'), broken, '壊れたファイルを上書きしない');
  const r2 = spawnSync(process.execPath, [...args, '--force-rebuild'], { encoding: 'utf8' });
  assert.equal(r2.status, 0, r2.stdout + r2.stderr);
  assert.notEqual(fs.readFileSync(out, 'utf8'), broken, '--force-rebuild で作り直す');
});

test('0.1.32 J2: 0.1.30〜0.1.31 の carry_over (UC への持ち越し) は引き継がない (要求の差分が宛先へ流した後の再生成で消える)。tiers は引き継ぐ', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01', 'SPEC-001-02'], status: 'planned', tiers: ['frontend'], carry_over: ['画面の見本 stories を直す'] }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.ok(!('carry_over' in byUc['貸出を登録する']), 'carry_over は引き継がない');
  assert.deepEqual(byUc['貸出を登録する'].tiers, ['frontend']);
  const schema = JSON.parse(fs.readFileSync(path.join(SCRIPTS, 'schema-use-cases.json'), 'utf8'));
  assert.ok(!schema.$defs.use_case.properties.carry_over, 'スキーマから carry_over を外した');
  assert.ok(schema.$defs.use_case.properties.tiers);
});

test('既存 use-cases の acceptance_ids (受入基準の単位の割り当て) を uc_id で引き継ぐ。無い UC には足さない', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: ['SPEC-001-01', 'SPEC-001-02'], status: 'done', acceptance_ids: ['SPEC-001-02-1', 'SPEC-001-01-1'] }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.deepEqual(byUc['貸出を登録する'].acceptance_ids, ['SPEC-001-02-1', 'SPEC-001-01-1'], '並びも変えない');
  const other = Object.values(byUc).find(u => u.uc !== '貸出を登録する');
  assert.ok(other && !('acceptance_ids' in other), '既存に無ければキーごと出さない');
  // 2 回目の再生成でも消えない
  const again = generate(reqData, bucText, new Map(Object.values(byUc).map(u => [u.uc_id, u])));
  assert.deepEqual(again.use_cases.find(u => u.uc_id === LOAN).acceptance_ids, ['SPEC-001-02-1', 'SPEC-001-01-1']);
  const schema = JSON.parse(fs.readFileSync(path.join(SCRIPTS, 'schema-use-cases.json'), 'utf8'));
  assert.ok(schema.$defs.use_case.properties.acceptance_ids);
  assert.ok(!schema.$defs.use_case.required.includes('acceptance_ids'), '任意の欄');
});

test('既存 use-cases の no_acceptance_reason (受入基準 0 件の理由) を acceptance_ids: [] と一緒に uc_id で引き継ぐ', () => {
  const existing = new Map([[LOAN, { uc_id: LOAN, slug: 'register-a-loan', spec_ids: [], status: 'planned', acceptance_ids: [], no_acceptance_reason: '設定の割り当てだけの機能 (テスト)' }]]);
  const byUc = Object.fromEntries(generate(reqData, bucText, existing).use_cases.map(u => [u.uc, u]));
  assert.deepEqual(byUc['貸出を登録する'].acceptance_ids, []);
  assert.equal(byUc['貸出を登録する'].no_acceptance_reason, '設定の割り当てだけの機能 (テスト)');
  assert.equal(byUc['貸出を登録する'].status, 'planned');
  const other = Object.values(byUc).find(u => u.uc !== '貸出を登録する');
  assert.ok(other && !('no_acceptance_reason' in other), '既存に無ければキーごと出さない');
  const schema = JSON.parse(fs.readFileSync(path.join(SCRIPTS, 'schema-use-cases.json'), 'utf8'));
  assert.ok(schema.$defs.use_case.properties.no_acceptance_reason);
});

test('画面を持たない製品 (interface_kind が gui 以外) では、画面の行があっても frontend の見込みを付けない', () => {
  const { inferTiers, readInterfaceKind } = require(path.join(SCRIPTS, 'genUseCases'));
  for (const kind of ['api', 'cli', 'batch']) {
    const byUc = Object.fromEntries(generate(reqData, bucText, new Map(), { interfaceKind: kind }).use_cases.map(u => [u.uc, u]));
    assert.deepEqual(byUc['貸出を登録する'].tiers_hint, ['backend'], kind);
    assert.deepEqual(byUc['リマインドを送信する'].tiers_hint, ['backend', 'worker'], kind);
  }
  assert.deepEqual(inferTiers({ screen: true, timer: false }), ['frontend', 'backend'], '既定は gui');
  // システム概要が無い・読めない・欄が無いときは gui
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2uc-'));
  const p = path.join(dir, 'システム概要.json');
  assert.equal(readInterfaceKind(p), 'gui');
  fs.writeFileSync(p, '{broken');
  assert.equal(readInterfaceKind(p), 'gui');
  fs.writeFileSync(p, JSON.stringify({ system_name: 'x' }));
  assert.equal(readInterfaceKind(p), 'gui');
  fs.writeFileSync(p, JSON.stringify({ interface_kind: 'API' }));
  assert.equal(readInterfaceKind(p), 'api');
});

test('genUseCases は BUC.tsv の隣のシステム概要から製品の種類を読む', () => {
  const run = (overview) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2uc-'));
    fs.copyFileSync(path.join(FIX, 'requirements-pass.yaml'), path.join(dir, 'requirements.yaml'));
    fs.copyFileSync(path.join(FIX, 'BUC.tsv'), path.join(dir, 'BUC.tsv'));
    if (overview) fs.writeFileSync(path.join(dir, 'システム概要.json'), JSON.stringify(overview));
    const out = path.join(dir, 'use-cases.yaml');
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'genUseCases.js'), path.join(dir, 'requirements.yaml'), path.join(dir, 'BUC.tsv'), out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return parseYaml(fs.readFileSync(out, 'utf8')).use_cases.find(u => u.uc === '貸出を登録する').tiers_hint;
  };
  assert.deepEqual(run({ system_name: 'x', interface_kind: 'api' }), ['backend']);
  assert.deepEqual(run({ system_name: 'x', interface_kind: 'gui' }), ['frontend', 'backend']);
  assert.deepEqual(run(null), ['frontend', 'backend']);
});

test('画面と API が混ざる製品 (interface_kind は gui): 「画面」の行がある UC にだけ frontend の見込みが付き、画面を使わない UC には付かない。書き方が要求の手順書にある', () => {
  const head = '業務\tBUC\t先\tアクティビティ\t次\tUC\t関連モデル1\t関連オブジェクト1\t関連モデル2\t関連オブジェクト2\t説明\t立場';
  const rows = [
    '備品貸出業務\t備品の貸出を予約する\t\t予約画面で貸出を予約する\t\t貸出を予約する\t情報\t貸出予約\t\t\t社員が予約する。\t社員',
    '備品貸出業務\t備品の貸出を予約する\t\t予約画面で貸出を予約する\t\t貸出を予約する\t画面\t貸出予約画面\tアクター\t社員\t\t社員',
    // 外の仕組みが API を呼ぶ機能: 「画面」の行を書かない (アクターは書いてよい)
    '備品貸出業務\t貸出の開始を知らせる\t\t予約を API で取得する\t\t貸出開始予定の予約を取得する\t情報\t貸出予約\tアクター\t運用担当\t画面は使わない。\tチャット通知の仕組み',
  ];
  const doc = generate({ requirements: [] }, [head, ...rows].join('\n') + '\n', new Map(), { interfaceKind: 'gui' });
  const byUc = Object.fromEntries(doc.use_cases.map((u) => [u.uc, u]));
  assert.deepEqual(byUc['貸出を予約する'].tiers_hint, ['frontend', 'backend']);
  assert.deepEqual(byUc['貸出開始予定の予約を取得する'].tiers_hint, ['backend']);
  assert.deepEqual(byUc['貸出開始予定の予約を取得する'].actors, ['運用担当'], 'アクターを書いても、画面の見込みは付かない');
  const skill = fs.readFileSync(path.resolve(SCRIPTS, '../SKILL.md'), 'utf8');
  assert.match(skill, /## 画面と API が混ざるプロダクト/);
  assert.match(skill, /\| 画面を使わない機能には、BUC\.tsv に「画面」の行を書かない \|/);
  assert.match(skill, /アクターの欄を空にするなど、ほかの欄を曲げて画面の見込みを外さない/);
});

test('実現する仕様 5 件と、別の仕様を含む 2 仕様の受入基準を検査・再生成できる', () => {
  const { collectSpecIds, validateSemantics } = require(path.join(SCRIPTS, 'validateUseCases'));
  const { acceptanceIndex } = require(path.resolve(SCRIPTS, '../../d2-common/scripts/lib/acceptance'));
  const req = structuredClone(reqData);
  const specs = req.requirements[0].specifications;
  for (const id of ['SPEC-001-03', 'SPEC-001-04', 'SPEC-001-05', 'SPEC-001-06']) {
    specs.push({ ...specs[0], id });
  }
  const spec_ids = ['SPEC-001-02', 'SPEC-001-01', 'SPEC-001-03', 'SPEC-001-04', 'SPEC-001-05'];
  const acceptance_ids = ['SPEC-001-02-1', 'SPEC-001-06-1'];
  const original = generate(req, bucText, new Map()).use_cases.find(u => u.uc_id === LOAN);
  const edited = { ...original, spec_ids, acceptance_ids };
  const validate = uc => validateSemantics({ use_cases: [uc] }, collectSpecIds(req), acceptanceIndex(req));
  assert.deepEqual(validate(edited), []);
  const regenerated = generate(req, bucText, new Map([[LOAN, edited]])).use_cases.find(u => u.uc_id === LOAN);
  assert.deepEqual(regenerated.spec_ids, spec_ids);
  assert.deepEqual(regenerated.acceptance_ids, acceptance_ids);
  assert.deepEqual(regenerated.spec_ids_added, ['SPEC-001-06']);
  assert.deepEqual(validate(regenerated), []);
  assert.match(validate({ ...regenerated, acceptance_ids: ['SPEC-001-06-999'] })[0].message, /連番が範囲外/);
});

test('ID が 8 桁と 12 桁の間で変わっても既存の値と順を保ち、新規は RDRA 順で後ろに足す', () => {
  const tsv = (...names) => '業務\tBUC\tUC\t関連モデル1\t関連オブジェクト1\n'
    + names.map(name => `連絡\t通知\t${name}\tアクター\t利用者\n`).join('');
  const requirements = { requirements: [] };
  const previous = generate(requirements, tsv('送信する', '通知122858'), new Map()).use_cases
    .map(uc => ({ ...uc, slug: `done-${uc.uc_id}`, status: 'done', tiers: ['service'], uc_english_name: 'Send notice' }));
  const byId = list => new Map(list.map(uc => [uc.uc_id, uc]));
  const expanded = generate(requirements, tsv('通知142976', '通知122858', '確認する', '送信する'), byId(previous)).use_cases;
  assert.deepEqual(expanded.map(uc => [uc.uc, uc.status, uc.uc_id.length]), [
    ['送信する', 'done', 12], ['通知122858', 'done', 12], ['通知142976', 'planned', 12], ['確認する', 'planned', 12],
  ]);
  assert.deepEqual(expanded.slice(0, 2).map(uc => [uc.slug, uc.tiers]), previous.map(uc => [uc.slug, uc.tiers]));
  const shortened = generate(requirements, tsv('確認する', '通知142976', '送信する'), byId(expanded)).use_cases;
  assert.deepEqual(shortened.map(uc => [uc.uc, uc.status, uc.uc_id.length]), [
    ['送信する', 'done', 8], ['通知142976', 'planned', 8], ['確認する', 'planned', 8],
  ]);
  assert.equal(shortened[0].slug, previous[0].slug);
  assert.equal(shortened[0].uc_english_name, 'Send notice');
  assert.equal(shortened[1].uc_english_name, undefined);
  const replacement = generate(requirements, tsv('通知142976'), byId(previous)).use_cases[0];
  assert.equal(replacement.uc_id, previous[1].uc_id);
  assert.equal(replacement.status, 'planned', '短い ID が同じでも別の機能の完了を引き継がない');
  assert.equal(replacement.uc_english_name, undefined);
});
