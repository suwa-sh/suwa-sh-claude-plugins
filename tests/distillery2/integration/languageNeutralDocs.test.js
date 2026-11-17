'use strict';
// 担当が読む手順書と入出力の正本に、特定の言語・道具・フォルダを直書きしない (0.5.0)。
// 手順書の本文は言語を問わない書き方にし、言語ごとの書き方は言語の組の手引き (d2-common/profiles/<組>/guide.md) に分ける。
// 担当は手順書のとおりに動くので、TypeScript 前提の文が残ると、bash のティアで TypeScript のテストを書こうとする。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2');
const SKILLS = path.join(PLUGIN, 'skills');
const read = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');
const PROFILES = path.join(SKILLS, 'd2-common/profiles');
const profileNames = fs.readdirSync(PROFILES).filter((d) => fs.existsSync(path.join(PROFILES, d, 'profile.json'))).sort();

// 言語を問わない手順書 (担当の固定指示と、その入口)
const NEUTRAL_DOCS = [
  'skills/d2-implement/SKILL.md',
  'skills/d2-implement/references/precheck.md',
  'skills/d2-implement/references/scenario.md',
  'skills/d2-implement/references/scaffold.md',
  'skills/d2-implement/references/tier-impl.md',
  'skills/d2-implement/references/integrate.md',
  'skills/d2-implement/references/gates.md',
  'skills/d2-verify/SKILL.md',
  'skills/d2-asbuilt/SKILL.md',
  'agents/d2-verifier.md',
];
// 特定の言語の、テストの置き場・ファイル名・道具・フォルダ
const LANGUAGE_SPECIFIC = /\.test\.tsx?|\.steps\.(?:ts|js)\b|test-app|\bapps\/|vitest|biome|pglite|supertest|\btsx\b|npm run|\.bats\b|shellcheck|shfmt/;

test('担当の手順書の本文に、特定の言語のテストの置き場・ファイル名・道具・apps/ を直書きしない', () => {
  const hits = [];
  for (const rel of NEUTRAL_DOCS) {
    read(rel).split('\n').forEach((line, i) => { if (LANGUAGE_SPECIFIC.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 80)}`); });
  }
  assert.deepEqual(hits, []);
});

test('入出力の正本 (dataflow.yaml) と d2-run の表は、ティアのフォルダ・単体テスト・step 定義を置き換えの書き方で書く (apps/ と拡張子を直書きしない)', () => {
  const yaml = read('skills/d2-common/references/dataflow.yaml').split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(yaml, /\bapps\/|\.test\.ts|\.steps\.ts|test-app/);
  assert.match(yaml, /path: "<tier-dir>\/\*\*"/);
  assert.match(yaml, /- "<tier-dir>\/<unit-tests>"/);
  assert.match(yaml, /path: "<tier-dir>\/test\/contract\/\*\*"/);
  assert.match(yaml, /path: "<owner-dir>\/migrations\/\*\*"/);
  assert.match(yaml, /- "features\/step_definitions\/<slug>\.steps\.<ext>"/);
  for (const rel of ['skills/d2-run/references/direct-io.md', 'skills/d2-run/references/subagent-template.md']) {
    assert.doesNotMatch(read(rel), /\bapps\/|\.test\.ts|\.steps\.ts|test-app/, rel);
  }
});

test('置き換えの書き方は d2-common の「パスの書き方」の 1 か所で定義する。使う手順書は、その節を名指しする', () => {
  const common = read('skills/d2-common/SKILL.md');
  const i = common.indexOf('\n## パスの書き方\n');
  const sec = common.slice(i, common.indexOf('\n## ', i + 5));
  for (const token of ['<tier-dir>', '<owner-dir>', '<unit-tests>', '<ext>', '<組>']) {
    assert.match(sec, new RegExp(`^\\| \`${token.replace(/[<>]/g, '\\$&')}\` \\|`, 'm'), `${token} の定義の行`);
  }
  assert.match(sec, /`apps\/` や拡張子を直書きしない/);
  assert.match(sec, /組が無い言語には手引きが無い。その言語のティアは、決定の記録と開発ルール \(`docs\/rules\/`\) に従う/);
  assert.match(sec, /`node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js --globs` が 1 行ずつ出す/);
  // <tier-dir> を使う手順書は、定義の節を名指しする
  for (const rel of ['skills/d2-implement/references/scaffold.md', 'skills/d2-implement/references/tier-impl.md', 'skills/d2-implement/references/integrate.md', 'skills/d2-run/references/direct-io.md', 'skills/d2-run/references/subagent-template.md']) {
    const t = read(rel);
    assert.match(t, /<tier-dir>/, rel);
    assert.match(t, /`<skills>\/d2-common\/SKILL\.md` の「パスの書き方」/, rel);
  }
  for (const rel of ['skills/d2-verify/SKILL.md', 'skills/d2-asbuilt/SKILL.md']) {
    const t = read(rel);
    assert.match(t, /`<tier-dir>` [^\n]*も、同じ決まりの置き換えである。\n定義は \[\.\.\/d2-common\/SKILL\.md\]\(\.\.\/d2-common\/SKILL\.md\) の「パスの書き方」にある。/, rel);
  }
});

test('同梱の言語の組は、定義 (profile.json の単体テストの glob)・開発ルールの断片 (rules.md)・担当の手引き (guide.md) を持つ。手引きは同じ節を持つ', () => {
  assert.deepEqual(profileNames, ['bash', 'typescript']);
  const REQUIRED = ['フォルダとレイヤ', '検査のコマンド', '単体テスト', '契約からの生成物', 'シナリオの step からの呼び出し方', 'テスト用の DB'];
  for (const name of profileNames) {
    const prof = JSON.parse(fs.readFileSync(path.join(PROFILES, name, 'profile.json'), 'utf8'));
    assert.ok(Array.isArray(prof.tier.unit_tests) && prof.tier.unit_tests.length, `${name}: tier.unit_tests`);
    assert.ok(fs.existsSync(path.join(PROFILES, name, 'rules.md')), `${name}: rules.md`);
    const guide = fs.readFileSync(path.join(PROFILES, name, 'guide.md'), 'utf8');
    assert.match(guide, new RegExp(`^# ${name} の組の手引き\\n`), name);
    const heads = [...guide.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    for (const h of REQUIRED) assert.ok(heads.some((x) => x === h || x.startsWith(`${h} `)), `${name}/guide.md に節「${h}」が無い (ある節: ${heads.join(' / ')})`);
    // 手引きの単体テストの置き場は、定義の glob と合う
    for (const g of prof.tier.unit_tests) {
      const file = g.slice(g.lastIndexOf('/') + 1); // 例: *.test.ts、*.bats
      assert.ok(guide.includes(file), `${name}/guide.md が単体テストのファイル名 ${file} に触れていない`);
    }
  }
});

test('担当の固定指示は、組の手引きを読むものに持ち、組が無い言語の扱い (開発ルールと実行設定に従う) を書く', () => {
  for (const rel of ['skills/d2-implement/references/scaffold.md', 'skills/d2-implement/references/tier-impl.md', 'skills/d2-implement/references/integrate.md']) {
    const t = read(rel);
    const i = t.indexOf('\n## 読むもの');
    const sec = t.slice(i, t.indexOf('\n## ', i + 5));
    assert.match(sec, /`<skills>\/d2-common\/profiles\/<組>\/guide\.md`/, `${rel}: 読むものに組の手引き`);
    assert.match(sec, /組が無い言語/, `${rel}: 組が無い言語の扱い`);
  }
  const skill = read('skills/d2-implement/SKILL.md');
  assert.match(skill, /言語ごとの書き方 \(単体テストの置き場と書き方、レイヤと読み込み、step からの呼び出し、契約からの生成物\) は、組の手引き `<skills>\/d2-common\/profiles\/<組>\/guide\.md` にある。/);
  assert.match(skill, /組が無い言語には手引きが無い。そのティアは、決定の記録から作った開発ルール \(`docs\/rules\/`\) と、実行設定のコマンドに従う。/);
  assert.match(read('skills/d2-verify/SKILL.md'), /^\| 組の手引き \| `<skills>\/d2-common\/profiles\/<組>\/guide\.md` \(自ティアの言語の組\)/m);
  // 進行役は、派遣文に手引きの絶対パスと置き換えの値を添える
  const tmpl = read('skills/d2-run/references/subagent-template.md');
  assert.match(tmpl, /④ の scaffold・tier・integrate・verify の派遣文に、担当が扱うティアの組の手引きを `組の手引き: <絶対パス>` の形で 1 行ずつ添える。/);
  assert.match(tmpl, /`node <skills>\/d2-common\/scripts\/checkScaffoldChanges\.js --globs` の出力のうち、そのティアの 1 行/);
});

test('計装を前提にした記述が、手順書・手引き・組の定義に無い (シナリオの実行は記録しない)', () => {
  const t = read('skills/d2-implement/references/integrate.md');
  assert.match(t, /^シナリオの実行は記録しない。記録を取るための部品 \(計装\) を、step にもテストの土台にも足さない。$/m);
  assert.match(t, /^\*\*step から対象を動かす書き方は、言語の組で違う。\*\* 組の手引きの「シナリオの step からの呼び出し方」を正とする。$/m);
  assert.doesNotMatch(t, /計装の(方式|範囲|結線)|trace\.mode|traces\/|--dry-run|トレース/, '結合の段の完了条件に、記録に出ることを求めない');
  // 完了条件は、静的・シナリオ・受入のゲートと、受入基準の網羅だけ
  const done = t.slice(t.indexOf('## 完了条件'));
  assert.deepEqual([...done.matchAll(/^- (?:\*\*)?(`node <skills>\/[^`]+`|受入|報告|共有)/gm)].length, 5);
  // 組の定義・手引き・開発ルールの断片に、実行の記録の取り方が無い
  for (const name of fs.readdirSync(PROFILES).filter((n) => fs.existsSync(path.join(PROFILES, n, 'profile.json')))) {
    assert.equal('trace' in JSON.parse(fs.readFileSync(path.join(PROFILES, name, 'profile.json'), 'utf8')), false, `${name}/profile.json`);
    assert.equal(fs.existsSync(path.join(PROFILES, name, 'trace')), false, `${name}/trace/`);
    for (const f of ['guide.md', 'rules.md']) assert.doesNotMatch(fs.readFileSync(path.join(PROFILES, name, f), 'utf8'), /計装|トレース|tracer|D2_TRACE|BASH_ENV/, `${name}/${f}`);
  }
  // 手順書と担当の定義のどこにも、記録の置き場・結合の段へ戻す操作・記録から描く図が残っていない
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const GONE = /<run>\/traces|runs\/[^\s`]*\/traces|D2_TRACE|return-to-integrate|returned_to_integrate|instrumentation_|sequence\.md` (へ|に)|tracer\.ts` \| シナリオ単位の計装/;
  const hits = [];
  for (const f of [...walk(path.join(PLUGIN, 'skills')), ...walk(path.join(PLUGIN, 'agents'))].filter((x) => /\.(md|yaml|json|js|cjs|mjs|ts|tpl)$/.test(x))) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (GONE.test(l)) hits.push(`${path.relative(PLUGIN, f)}:${i + 1}`); });
  }
  // 残してよいのは、前の版の欄を落とす処理 (extractAsBuilt.js の DROPPED_UC_KEYS) だけ
  assert.deepEqual(hits.filter((h) => !/^skills\/d2-asbuilt\/scripts\/extractAsBuilt\.js:/.test(h)), []);
});

test('検証役は、経路と副作用を、シナリオのレポート (どの step が通ったか) とコードの読み取りで確かめる (実行の記録を読まない)', () => {
  const v = read('skills/d2-verify/references/viewpoints.md');
  const rowText = v.split('\n').find((l) => l.startsWith('| シナリオ ↔ 経路と副作用 |'));
  assert.ok(rowText, 'viewpoints.md に「シナリオ ↔ 経路と副作用」の行がある');
  assert.match(rowText, /`reports\/uc-bdd\.json` と `reports\/acceptance-api\.json` の step ごとの結果/);
  assert.match(rowText, /シナリオのどの step が通ったかをレポートで見る/);
  assert.match(rowText, /通った `もし` の step が動かす入口から、コードの呼び出しを辿り/);
  assert.match(rowText, /Then が確かめていない副作用が無いかを、同じ経路のコードで確かめる/);
  assert.match(rowText, /根拠には、レポートのシナリオと step、コード位置 `path:line` を書く/);
  assert.doesNotMatch(v, /トレース|traces\//);
  const skill = read('skills/d2-verify/SKILL.md');
  assert.doesNotMatch(skill, /トレース|traces\//);
  assert.match(skill, /手順 2 の根拠には、レポートの該当箇所 \(シナリオと step\)、コード位置 `path:line`、要求の行のどれかを書く。/);
  assert.doesNotMatch(read('agents/d2-verifier.md'), /トレース/);
});

test('bash の組の手引きの読み込みの書き方は、組の定義 (依存の向きの検査の読み方) と合う', () => {
  const guide = fs.readFileSync(path.join(PROFILES, 'bash/guide.md'), 'utf8');
  const text = JSON.parse(fs.readFileSync(path.join(PROFILES, 'bash/profile.json'), 'utf8')).arch.text;
  assert.ok(guide.includes(`\`${text.ignore_marker}\``), '検査しない印');
  assert.deepEqual(text.files, ['**/*.sh', '**/*.bash']);
  assert.match(guide, /検査の対象は `\*\*\/\*\.sh` と `\*\*\/\*\.bash` である。`test\/` と `tests\/` の下は対象にしない/);
  // 手引きの例の「自分のフォルダ」の書き方は、定義にある書き方
  for (const self of ['$(dirname "${BASH_SOURCE[0]}")', '${BASH_SOURCE[0]%/*}']) {
    assert.ok(text.self_dir.includes(self), `profile.json の self_dir に ${self}`);
    assert.ok(guide.includes(`source "${self}/../domain/job_map.sh"`), `手引きの例: ${self}`);
  }
  assert.match(guide, /\*\*解決できない読み込み文は、検査が落とす。\*\*/);
  assert.match(fs.readFileSync(path.join(SKILLS, 'd2-foundation/scripts/archTextCheck.template.mjs'), 'utf8'), /解決できない読み込み文も exit 1/);
});

test('決定の段の文書は、同梱の組が無い言語のティアで決定の記録に書くこと (全観点・単体テストの glob・CI の準備・テストの方式) を示し、直下のティアの例を持つ', () => {
  const tiers = read('skills/d2-decide/references/decision-candidates/tiers.md');
  assert.match(tiers, /^## 言語と道具 \(ティアごと\)$/m);
  assert.match(tiers, /同梱の組は `typescript` \(別の書き方: `ts` \/ `javascript` \/ `node`\) と `bash` \(`sh` \/ `shell`\) である/);
  for (const cell of ['機械チェックの ADR の `checks.tiers.<id>`', '同じ `test` の `report` と `files`', '機械チェックの ADR の `checks.ci.setup`', '機械チェックの ADR の `checks.repo.arch`', 'テスト方針の ADR の `testing`']) {
    assert.ok(tiers.includes(`| ${cell} |`), cell);
  }
  assert.match(tiers, /from: "ops\/\*\*"\n {4}to: "facade\/src\/\*\*"/, '直下のティアの arch_test の例');
  assert.match(tiers, /\{ id: facade, dir: facade, kind: cli, lang: bash,/);
  // 別の書き方は、組の aliases と合う
  for (const [name, aliases] of [['typescript', ['ts', 'javascript', 'node']], ['bash', ['sh', 'shell']]]) {
    const prof = JSON.parse(fs.readFileSync(path.join(PROFILES, name, 'profile.json'), 'utf8'));
    for (const a of aliases) assert.ok(prof.aliases.includes(a), `${name} の aliases に ${a}`);
  }
  const checks = read('skills/d2-decide/references/decision-candidates/machine-checks.md');
  assert.match(checks, /^## 同梱の組が無い言語のティア$/m);
  assert.match(checks, /files: \["\*\*\/\*_test\.go"\] +# 単体テストのファイルの glob \(ティアのフォルダからの相対\)。必須/);
  assert.match(checks, /`\{dir\}` はティアのフォルダ、`\{name\}` はその末尾の名前、`\{report\}` はレポートの出力先/);
  assert.doesNotMatch(checks, /`\{dir\}` が `apps\/` の下の名前/);
  assert.match(read('skills/d2-decide/references/decision-candidates/app-layers.md'), /from: "facade\/src\/domain\/\*\*"/);
  assert.match(read('skills/d2-decide/references/required-decisions.md'), /同梱の言語の組 \(typescript \/ bash\) が無い言語は、機械チェックとテスト方針の ADR に書くことが増える/);
  assert.match(read('skills/d2-decide/SKILL.md'), /^\| 言語に同梱の組が無いとき \|/m);
  // 基盤が読むキーの説明は、依存の向きの検査の道具を dependency-cruiser に決め打ちしない
  const inputs = read('skills/d2-common/references/adr-inputs.md');
  assert.match(inputs, /\| `text` \(bash の組の既定\) \| `scripts\/arch-text-check\.mjs` \|/);
  assert.doesNotMatch(inputs, /生成される dependency-cruiser ルールには影響しない/);
});

test('既知の落とし穴: 契約テストが 0 件で落ちるときの見方が、進行役のトラブルシューティングにある (索引からも辿れる)', () => {
  const t = read('skills/d2-run/references/troubleshooting.md');
  assert.doesNotMatch(t, /計装|トレース|D2_TRACE/, '実行の記録が 0 行になる、という落とし穴は無くなった');
  assert.match(t, /^## 契約テストが 0 件で落ちる \(`contract tests ran 0 tests` \/ `required job\(s\) skipped`\)$/m);
  assert.match(t, /結果の `unsupported` \(契約の id・種類・組・何が足りないかの `message`\)/);
  // ゲートが出す文言と合う
  const gates = read('skills/d2-common/scripts/runGates.js');
  assert.match(gates, /contract tests ran 0 tests/);
  assert.match(gates, /required job\(s\) skipped/);
  assert.match(read('skills/d2-common/references/troubleshooting.md'), /runGates の出力の保存先、契約テストが 0 件で落ちるときの見方/);
  assert.match(read('skills/d2-implement/references/gates.md'), /必須の契約テストが 0 件で落ちたとき[^\n]*`<skills>\/d2-common\/references\/troubleshooting\.md` の索引から辿る/);
});

test('プラグインの README は、言語と構成を決定の段で決めること・同梱の組・組が無い言語の扱いを示す', () => {
  const t = read('README.md');
  const i = t.indexOf('\n## 対象プロジェクトの構成\n');
  const sec = t.slice(i, t.indexOf('\n## Installation'));
  assert.match(sec, /言語・道具・フォルダ・テストの方式は、決定の段 \(② の ADR\) で決める。/);
  assert.match(sec, /^\| 同梱の組がある言語 \(typescript・bash\) \|/m);
  assert.match(sec, /^\| 同梱の組が無い言語 \(Go・Python など\) \| 既定が無い。/m);
  assert.match(sec, /^\| 組を足す \|/m);
  assert.doesNotMatch(sec, /^apps\/<tier>\/ /m, '特定の言語の構成を唯一の形として書かない');
  assert.match(t.slice(t.indexOf('\n## 状態\n')), /\| bash の組 \(コマンドライン型\) \|[^\n]*要望から 1 機能までの通しは確かめていない \|/);
});
