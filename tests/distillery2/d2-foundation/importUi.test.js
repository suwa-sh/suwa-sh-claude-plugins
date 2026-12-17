'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { run } = require('../../../plugins/distillery2/skills/d2-foundation/scripts/importUi');
const { parseYaml } = require('../../../plugins/distillery2/skills/d2-common/scripts/lib/yaml');

function writeFile(p, content) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

function manifest(cwd) {
  const text = fs.readFileSync(path.join(cwd, 'packages/ui/.imported.yaml'), 'utf8');
  return parseYaml(text.split('\n').filter(l => !l.startsWith('#')).join('\n'));
}

test('src/ 配下の tokens/tokens.json を packages/ui に取り込む', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  const design = path.join(cwd, 'design');
  writeFile(path.join(design, 'src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(design, 'src/tokens/tokens.json'), '{"primitive":{}}');

  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 0);
  assert.ok(fs.existsSync(path.join(cwd, 'packages/ui/tokens/tokens.json')), 'tokens が取り込まれる');
  assert.ok(fs.existsSync(path.join(cwd, 'packages/ui/components/ui/Button.tsx')));
  const paths = manifest(cwd).files.map(f => f.path);
  assert.ok(paths.includes('tokens/tokens.json'), JSON.stringify(paths));
  // npm workspace 用の package.json (@repo/ui) を書く
  const uiPkg = JSON.parse(fs.readFileSync(path.join(cwd, 'packages/ui/package.json'), 'utf8'));
  assert.equal(uiPkg.name, '@repo/ui');
  assert.equal(uiPkg.type, 'module');
  assert.ok(uiPkg.main, 'main entry set');
});

test('src/ の外 (ルート直下) の tokens/ も防御的に取り込む', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  const design = path.join(cwd, 'design');
  writeFile(path.join(design, 'src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(design, 'tokens/tokens.json'), '{"primitive":{}}'); // src/ の外

  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 0);
  assert.ok(fs.existsSync(path.join(cwd, 'packages/ui/tokens/tokens.json')), 'ルート tokens も取り込まれる');
  const paths = manifest(cwd).files.map(f => f.path);
  assert.ok(paths.includes('tokens/tokens.json'), JSON.stringify(paths));
});

test('既存 packages/ui/package.json の手編集 (exports) を保持し、管理キーだけ更新する (Finding 6)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  writeFile(path.join(cwd, 'design/src/components/ui/Button.tsx'), 'export const Button = () => null;');
  const pkgPath = path.join(cwd, 'packages/ui/package.json');

  assert.equal(run({ from: 'design', cwd }).code, 0);
  // ユーザーが exports を足し、管理キー (name) を書き換える
  const edited = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  edited.exports = { '.': './index.ts' };
  edited.dependencies = { clsx: '^2.0.0' };
  edited.name = 'hand-edited';
  fs.writeFileSync(pkgPath, JSON.stringify(edited, null, 2) + '\n');

  assert.equal(run({ from: 'design', cwd }).code, 0);
  const after = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  assert.deepEqual(after.exports, { '.': './index.ts' }, '手編集の exports を保持する');
  assert.deepEqual(after.dependencies, { clsx: '^2.0.0' }, '手編集の dependencies を保持する');
  assert.equal(after.name, '@repo/ui', '管理キー name は取り込み側の値へ戻す');
  assert.equal(after.type, 'module', '管理キー type を維持する');
});

test('取り込み中の書き込みエラーから再実行しても package.json の手編集を保つ', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-import-interrupted-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const from = 'docs/design/storybook-app';
  const target = path.join(cwd, 'packages/ui/package.json');
  const before = '{"name":"@repo/ui","exports":{"./custom":"./custom.js"}}\n';
  writeFile(path.join(cwd, from, 'src/index.ts'), 'export {};\n');
  writeFile(target, before);
  const write = fs.writeFileSync;
  const fault = t.mock.method(fs, 'writeFileSync', (file, content, ...args) => {
    if (String(content).includes('./custom.js')) {
      write(file, '', ...args);
      throw new Error('書き込みを中断');
    }
    return write(file, content, ...args);
  });
  assert.throws(() => run({ cwd, from }), /書き込みを中断/);
  fault.mock.restore();
  const preserved = fs.readFileSync(target, 'utf8');
  assert.equal(run({ cwd, from }).code, 0);
  assert.equal(preserved, before);
  assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).exports['./custom'], './custom.js');
});

test('同じ入力での再実行は .imported.yaml / package.json をバイト一致させる (Finding 7)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  writeFile(path.join(cwd, 'design/src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(cwd, 'design/src/tokens/tokens.json'), '{"primitive":{}}');
  const manifestPath = path.join(cwd, 'packages/ui/.imported.yaml');
  const pkgPath = path.join(cwd, 'packages/ui/package.json');

  assert.equal(run({ from: 'design', cwd }).code, 0);
  const y1 = fs.readFileSync(manifestPath);
  const p1 = fs.readFileSync(pkgPath);

  assert.equal(run({ from: 'design', cwd }).code, 0);
  const y2 = fs.readFileSync(manifestPath);
  const p2 = fs.readFileSync(pkgPath);

  assert.ok(y1.equals(y2), '.imported.yaml が 2 回の実行でバイト一致する (imported_at を据え置く)');
  assert.ok(p1.equals(p2), 'package.json が 2 回の実行でバイト一致する');
  // 内容が変わったら imported_at を更新する
  const before = parseYaml(y2.toString().split('\n').filter(l => !l.startsWith('#')).join('\n'));
  writeFile(path.join(cwd, 'design/src/components/ui/Card.tsx'), 'export const Card = () => null;');
  assert.equal(run({ from: 'design', cwd }).code, 0);
  const after = parseYaml(fs.readFileSync(manifestPath, 'utf8').split('\n').filter(l => !l.startsWith('#')).join('\n'));
  assert.notEqual(after.content_sha256, before.content_sha256, 'ファイルが増えたら content_sha256 が変わる');
});

test('0.1.32 J2: 前回の一覧にあって取り込み元から消えたファイルは packages/ui からも消え、.imported.yaml の一覧が更新される。一覧に無いファイルは触らない', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  writeFile(path.join(cwd, 'design/src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(cwd, 'design/src/stories/Old.stories.tsx'), 'export default {};');
  writeFile(path.join(cwd, 'design/src/tokens/tokens.json'), '{"primitive":{}}');
  assert.equal(run({ from: 'design', cwd }).code, 0);
  assert.ok(fs.existsSync(path.join(cwd, 'packages/ui/stories/Old.stories.tsx')));
  writeFile(path.join(cwd, 'packages/ui/handmade.ts'), 'export const x = 1;');
  fs.rmSync(path.join(cwd, 'design/src/stories/Old.stories.tsx'));
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 0);
  assert.deepEqual(r.removed, ['stories/Old.stories.tsx']);
  assert.ok(!fs.existsSync(path.join(cwd, 'packages/ui/stories/Old.stories.tsx')), '消えたファイルは取り込み先からも消える');
  assert.ok(!fs.existsSync(path.join(cwd, 'packages/ui/stories')), '空になったディレクトリも消える');
  assert.ok(fs.existsSync(path.join(cwd, 'packages/ui/handmade.ts')), '一覧に無いファイルは触らない');
  assert.deepEqual(manifest(cwd).files.map(f => f.path), ['components/ui/Button.tsx', 'tokens/tokens.json']);
  // もう一度回しても何も消えない
  assert.deepEqual(run({ from: 'design', cwd }).removed, []);
  // 一覧に packages/ui の外を指す項目があっても消さない (一覧は追跡ファイルで人が書き換えうる)
  writeFile(path.join(cwd, 'outside.txt'), 'keep');
  const manifestPath = path.join(cwd, 'packages/ui/.imported.yaml');
  fs.writeFileSync(manifestPath, fs.readFileSync(manifestPath, 'utf8').replace('files:', 'files:\n  - path: ../../outside.txt\n    sha256: x\n  - path: /etc/hosts\n    sha256: x'));
  assert.deepEqual(run({ from: 'design', cwd }).removed, []);
  assert.ok(fs.existsSync(path.join(cwd, 'outside.txt')), '外のファイルは消えない');
});

test('取り込みの後に packages/ui を biome で整形する (biome が無ければ飛ばす。0.3.0)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  writeFile(path.join(cwd, 'design/src/components/ui/Button.tsx'), 'export const Button = () => null;');
  assert.equal(run({ from: 'design', cwd }).format, 'skipped (biome が無い)');
  // 偽の biome: 受け取った引数を書き残す
  const bin = path.join(cwd, 'node_modules/.bin/biome');
  writeFile(bin, '#!/bin/sh\necho "$@" > "$(dirname "$0")/../../biome-args.txt"\n');
  fs.chmodSync(bin, 0o755);
  assert.equal(run({ from: 'design', cwd }).format, 'formatted');
  assert.equal(fs.readFileSync(path.join(cwd, 'biome-args.txt'), 'utf8').trim(), 'format --write --no-errors-on-unmatched packages/ui');
  writeFile(bin, '#!/bin/sh\necho broken >&2\nexit 1\n');
  assert.match(run({ from: 'design', cwd }).format, /^failed \(exit 1\): broken/, '整形できなくても取り込みは成功し、報告だけする');
});

test('画面の CSS の入口 (packages/ui/entry.css): Tailwind の CSS が 1 本ならそれを指す。0 本・2 本なら書かない (0.3.0)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  const design = path.join(cwd, 'design');
  writeFile(path.join(design, 'src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(design, 'src/styles/design-tokens.css'), ':root { --x: 1px; }');
  const entry = path.join(cwd, 'packages/ui/entry.css');
  assert.equal(run({ from: 'design', cwd }).css, 'none (Tailwind の CSS が無い)');
  assert.ok(!fs.existsSync(entry));
  writeFile(path.join(design, 'src/app/globals.css'), "@import 'tailwindcss';\n@import '../styles/design-tokens.css';\n");
  assert.equal(run({ from: 'design', cwd }).css, 'entry.css → app/globals.css');
  assert.match(fs.readFileSync(entry, 'utf8'), /^@import "\.\/app\/globals\.css";$/m);
  assert.match(fs.readFileSync(entry, 'utf8'), /^@source "\.\/";$/m, '部品にだけ書いたクラスも画面の build に出す (packages/ui を走査させる)');
  writeFile(path.join(design, 'src/styles/globals.css'), '@import "tailwindcss";\n');
  assert.match(run({ from: 'design', cwd }).css, /^none \(Tailwind の CSS が 2 本/);
  assert.ok(!fs.existsSync(entry), '前に書いた入口は消す (どちらを指すか決められない)');
});

test('取り込み元が同じ名前の entry.css を持つなら入口に使わず、取り込んだファイルを上書きしない。Tailwind の CSS が無くなれば、前に書いた入口を消す。画面のティアのファイルには触らない', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  const design = path.join(cwd, 'design');
  // 画面のスタイルの入口は担当が作る。取り込みは、packages/ui の外のファイルを書き換えない
  const app = path.join(cwd, 'apps/frontend/src/styles.css');
  writeFile(app, '@import "tailwindcss";\n');
  writeFile(path.join(design, 'src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(design, 'src/styles/globals.css'), '@import "tailwindcss";\n');
  const r = run({ from: 'design', cwd });
  assert.equal(r.css, 'entry.css → styles/globals.css');
  assert.equal('styles' in r, false, '画面のスタイルの入口の切り替えは持たない');
  assert.equal(fs.readFileSync(app, 'utf8'), '@import "tailwindcss";\n');
  fs.rmSync(path.join(design, 'src/styles/globals.css'));
  run({ from: 'design', cwd });
  assert.ok(!fs.existsSync(path.join(cwd, 'packages/ui/entry.css')));
  writeFile(path.join(design, 'src/styles/globals.css'), '@import "tailwindcss";\n');
  writeFile(path.join(design, 'src/entry.css'), '/* design の入口 */\n');
  const own = run({ from: 'design', cwd });
  assert.match(own.css, /^none \(取り込み元に entry\.css がある/);
  assert.match(fs.readFileSync(path.join(cwd, 'packages/ui/entry.css'), 'utf8'), /design の入口/, '取り込んだファイルは上書きしない');
  assert.equal(fs.readFileSync(app, 'utf8'), '@import "tailwindcss";\n');
});

test('Tailwind の CSS の検出はコメントの中の @import を数えない (0.3.0)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  const design = path.join(cwd, 'design');
  writeFile(path.join(design, 'src/components/ui/Button.tsx'), 'export const Button = () => null;');
  writeFile(path.join(design, 'src/styles/globals.css'), '@import "tailwindcss";\n');
  writeFile(path.join(design, 'src/styles/old.css'), '/* 前は @import "tailwindcss"; をここに書いていた */\n.x { color: red; }\n');
  assert.equal(run({ from: 'design', cwd }).css, 'entry.css → styles/globals.css');
});


test('入口: index が無ければ story・テストを除いた部品を main にし、module・types も既存の package.json ごとそろえる (0.3.0)', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-'));
  const design = path.join(cwd, 'design');
  writeFile(path.join(design, 'src/components/domain/AvailabilityBadge.stories.tsx'), 'export default {};');
  writeFile(path.join(design, 'src/components/domain/AvailabilityBadge.tsx'), 'export const B = () => null;');
  writeFile(path.join(cwd, 'packages/ui/package.json'), JSON.stringify({ name: '@repo/ui', main: 'old.tsx', module: 'old.tsx', types: 'old.tsx', exports: { '.': './x' } }));
  assert.equal(run({ from: 'design', cwd }).entry, 'components/domain/AvailabilityBadge.tsx');
  writeFile(path.join(design, 'src/index.ts'), "export * from './components/domain/AvailabilityBadge';");
  assert.equal(run({ from: 'design', cwd }).entry, 'index.ts');
  const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'packages/ui/package.json'), 'utf8'));
  assert.deepEqual([pkg.main, pkg.module, pkg.types], ['index.ts', 'index.ts', 'index.ts']);
  assert.deepEqual(pkg.exports, { '.': './x' }, '手で足した設定は残す');
});

// ---- 機能が足した画面部品 (取り込みの一覧に無いファイル) ----
const UI = require('../../../plugins/distillery2/skills/d2-foundation/scripts/importUi');

function uiRepo() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-added-'));
  writeFile(path.join(cwd, 'design/src/index.ts'), "export * from './components/Button';\n");
  writeFile(path.join(cwd, 'design/src/components/Button.tsx'), 'export const Button = () => null;\n');
  assert.equal(run({ from: 'design', cwd }).code, 0);
  return cwd;
}

test('機能が足した画面部品は、取り込み直しの後も消えず、上書きされない。足した部品の一覧は、取り込みの一覧に無いファイルから機械で出る', () => {
  const cwd = uiRepo();
  assert.deepEqual(UI.addedFiles(cwd), [], '取り込んだ直後は、足した部品は無い (package.json・取り込みの一覧・CSS の入口は数えない)');
  writeFile(path.join(cwd, 'packages/ui/components/DateRange.tsx'), 'export const DateRange = () => null; // 機能が足した\n');
  writeFile(path.join(cwd, 'packages/ui/stories/DateRange.stories.tsx'), 'export default {};\n');
  writeFile(path.join(cwd, 'packages/ui/node_modules/x/index.js'), '// 依存の導入が作るフォルダは数えない\n');
  assert.deepEqual(UI.addedFiles(cwd), ['components/DateRange.tsx', 'stories/DateRange.stories.tsx']);
  // 取り込み元が変わって取り込み直しても、足した部品はそのまま
  writeFile(path.join(cwd, 'design/src/components/Button.tsx'), 'export const Button = () => 1;\n');
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 0);
  assert.equal(fs.readFileSync(path.join(cwd, 'packages/ui/components/Button.tsx'), 'utf8'), 'export const Button = () => 1;\n');
  assert.equal(fs.readFileSync(path.join(cwd, 'packages/ui/components/DateRange.tsx'), 'utf8'), 'export const DateRange = () => null; // 機能が足した\n');
  assert.ok(!manifest(cwd).files.some((f) => f.path === 'components/DateRange.tsx'), '足した部品は、取り込みの一覧に載らない');
  assert.deepEqual(UI.addedFiles(cwd), ['components/DateRange.tsx', 'stories/DateRange.stories.tsx']);
  // 入口 (取り込み元の index) は変わらない: 足した部品は、ファイルのパスで読む
  assert.equal(manifest(cwd).entry, 'index.ts');
  assert.equal(fs.readFileSync(path.join(cwd, 'packages/ui/index.ts'), 'utf8'), "export * from './components/Button';\n");
});

test('取り込み元が、機能が足した部品と同じパスに違う中身を持つと、上書きせずに止まる (何も書かない)。同じ中身なら通り、取り込みの一覧に載る', () => {
  const cwd = uiRepo();
  writeFile(path.join(cwd, 'packages/ui/components/DateRange.tsx'), 'export const DateRange = () => null; // 機能が足した\n');
  writeFile(path.join(cwd, 'design/src/components/DateRange.tsx'), 'export const DateRange = () => 2; // 見本の側で別に作った\n');
  writeFile(path.join(cwd, 'design/src/components/Button.tsx'), 'export const Button = () => 1;\n');
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 1);
  assert.deepEqual(r.collisions, ['components/DateRange.tsx']);
  assert.equal(fs.readFileSync(path.join(cwd, 'packages/ui/components/DateRange.tsx'), 'utf8'), 'export const DateRange = () => null; // 機能が足した\n');
  assert.equal(fs.readFileSync(path.join(cwd, 'packages/ui/components/Button.tsx'), 'utf8'), 'export const Button = () => null;\n', '止まったときは、ほかのファイルも書かない');
  // 中身をそろえれば通る
  writeFile(path.join(cwd, 'design/src/components/DateRange.tsx'), 'export const DateRange = () => null; // 機能が足した\n');
  assert.equal(run({ from: 'design', cwd }).code, 0);
  assert.ok(manifest(cwd).files.some((f) => f.path === 'components/DateRange.tsx'));
  assert.deepEqual(UI.addedFiles(cwd), []);
});

test('--adopt: 機能が足した部品を、画面部品の見本 (取り込み元) へ同じパスで写す。続けて取り込むと取り込みの一覧に載り、足した部品は 0 件になる。見本に違う中身があれば、写さずに止まる', () => {
  const cwd = uiRepo();
  writeFile(path.join(cwd, 'packages/ui/components/DateRange.tsx'), 'export const DateRange = () => null;\n');
  writeFile(path.join(cwd, 'packages/ui/stories/DateRange.stories.tsx'), 'export default {};\n');
  const a = UI.adopt({ from: 'design', cwd });
  assert.equal(a.code, 0);
  assert.deepEqual(a.adopted, ['components/DateRange.tsx', 'stories/DateRange.stories.tsx']);
  assert.equal(fs.readFileSync(path.join(cwd, 'design/src/components/DateRange.tsx'), 'utf8'), 'export const DateRange = () => null;\n');
  assert.ok(!manifest(cwd).files.some((f) => f.path === 'components/DateRange.tsx'), '--adopt は写すだけで、取り込まない');
  assert.equal(run({ from: 'design', cwd }).code, 0);
  assert.deepEqual(UI.addedFiles(cwd), []);
  assert.deepEqual(UI.adopt({ from: 'design', cwd }).adopted, [], '2 回目は写すものが無い');
  // 見本の側に、同じパスで違う中身がある
  writeFile(path.join(cwd, 'packages/ui/components/Badge.tsx'), 'export const Badge = () => null;\n');
  writeFile(path.join(cwd, 'packages/ui/components/Chip.tsx'), 'export const Chip = () => null;\n');
  writeFile(path.join(cwd, 'design/src/components/Badge.tsx'), 'export const Badge = () => 9;\n');
  const b = UI.adopt({ from: 'design', cwd });
  assert.equal(b.code, 1);
  assert.deepEqual(b.conflicts, ['components/Badge.tsx']);
  assert.ok(!fs.existsSync(path.join(cwd, 'design/src/components/Chip.tsx')), '止まったときは、ほかのファイルも写さない');
  // コマンドの形 (JSON 1 行)
  const { spawnSync } = require('node:child_process');
  const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation/scripts/importUi.js');
  const list = spawnSync(process.execPath, [script, '--list-added', '--cwd', cwd], { encoding: 'utf8' });
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(JSON.parse(list.stdout), { dir: 'packages/ui', added: ['components/Badge.tsx', 'components/Chip.tsx'] });
  const cli = spawnSync(process.execPath, [script, '--from', 'design', '--adopt', '--cwd', cwd], { encoding: 'utf8' });
  assert.equal(cli.status, 1);
  assert.deepEqual(JSON.parse(cli.stdout).conflicts, ['components/Badge.tsx']);
});

test('機能が足した部品に symlink があれば、誤りにして止める: 置き場の外のファイル (秘密情報など) を、足した部品の一覧に載せない・見本へ写さない', () => {
  const cwd = uiRepo();
  writeFile(path.join(cwd, 'secret.env'), 'TOKEN=abc\n');
  writeFile(path.join(cwd, 'outside/Inner.tsx'), 'export const Inner = 1;\n');
  writeFile(path.join(cwd, 'packages/ui/components/DateRange.tsx'), 'export const DateRange = () => null;\n');
  fs.symlinkSync(path.join(cwd, 'secret.env'), path.join(cwd, 'packages/ui/components/Leak.tsx'));
  fs.symlinkSync(path.join(cwd, 'outside'), path.join(cwd, 'packages/ui/linked'));
  assert.deepEqual(UI.addedFiles(cwd), ['components/DateRange.tsx'], '通常のファイルだけを数える (symlink の先へ入らない)');
  assert.deepEqual(UI.scanAdded(cwd), { added: ['components/DateRange.tsx'], symlinks: ['components/Leak.tsx', 'linked'] });
  const a = UI.adopt({ from: 'design', cwd });
  assert.equal(a.code, 1);
  assert.deepEqual(a.symlinks, ['components/Leak.tsx', 'linked']);
  assert.deepEqual(a.adopted, []);
  assert.ok(!fs.existsSync(path.join(cwd, 'design/src/components/Leak.tsx')), '置き場の外の中身を見本へ写さない');
  assert.ok(!fs.existsSync(path.join(cwd, 'design/src/components/DateRange.tsx')), '止まったときは、ほかのファイルも写さない');
  assert.ok(!fs.existsSync(path.join(cwd, 'design/src/linked')));
  const { spawnSync } = require('node:child_process');
  const script = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-foundation/scripts/importUi.js');
  const list = spawnSync(process.execPath, [script, '--list-added', '--cwd', cwd], { encoding: 'utf8' });
  assert.equal(list.status, 1, 'symlink があれば --list-added も exit 1');
  assert.deepEqual(JSON.parse(list.stdout), { dir: 'packages/ui', added: ['components/DateRange.tsx'], symlinks: ['components/Leak.tsx', 'linked'] });
  assert.match(list.stderr, /symlink/);
  // 見本の側の写し先が symlink のときも、その先へ書かない
  fs.rmSync(path.join(cwd, 'packages/ui/components/Leak.tsx'));
  fs.rmSync(path.join(cwd, 'packages/ui/linked'));
  writeFile(path.join(cwd, 'victim.txt'), 'keep\n');
  fs.symlinkSync(path.join(cwd, 'victim.txt'), path.join(cwd, 'design/src/components/DateRange.tsx'));
  const b = UI.adopt({ from: 'design', cwd });
  assert.equal(b.code, 1);
  assert.deepEqual(b.conflicts, ['components/DateRange.tsx']);
  assert.equal(fs.readFileSync(path.join(cwd, 'victim.txt'), 'utf8'), 'keep\n');
});

test('取り込み直しも symlink を辿らない: 取り込み先の同じパスが symlink なら、その先 (置き場の外) を読まず・書かずに止まる。取り込み元の symlink と、取り込みが自分で書くファイルの symlink も同じ', () => {
  // 取り込み先が symlink (中身が取り込み元と同じでも、その先へ書かない)
  const cwd = uiRepo();
  const outside = path.join(cwd, 'outside.txt');
  fs.writeFileSync(outside, 'export const Extra = () => null;\n');
  writeFile(path.join(cwd, 'design/src/components/Extra.tsx'), 'export const Extra = () => 1;\n');
  fs.symlinkSync(outside, path.join(cwd, 'packages/ui/components/Extra.tsx'));
  writeFile(path.join(cwd, 'design/src/components/Button.tsx'), 'export const Button = () => 1;\n');
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 1);
  assert.deepEqual(r.symlinks, ['取り込み先: components/Extra.tsx']);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'export const Extra = () => null;\n', '置き場の外のファイルを書き換えない');
  assert.equal(fs.readFileSync(path.join(cwd, 'packages/ui/components/Button.tsx'), 'utf8'), 'export const Button = () => null;\n', '止まったときは、ほかのファイルも書かない');
  // 中身が同じ symlink でも通さない
  fs.writeFileSync(outside, 'export const Extra = () => 1;\n');
  assert.equal(run({ from: 'design', cwd }).code, 1);
  // 途中のフォルダが symlink で置き場の外へ出る
  const cwd2 = uiRepo();
  fs.mkdirSync(path.join(cwd2, 'elsewhere'));
  fs.symlinkSync(path.join(cwd2, 'elsewhere'), path.join(cwd2, 'packages/ui/extra'));
  writeFile(path.join(cwd2, 'design/src/extra/New.tsx'), 'export const New = () => null;\n');
  const r2 = run({ from: 'design', cwd: cwd2 });
  assert.equal(r2.code, 1);
  assert.deepEqual(r2.symlinks, ['取り込み先: extra/New.tsx']);
  assert.deepEqual(fs.readdirSync(path.join(cwd2, 'elsewhere')), []);
  // 取り込み元の symlink (見本の外を読まない)
  const cwd3 = uiRepo();
  fs.writeFileSync(path.join(cwd3, 'secret.txt'), 'token\n');
  fs.symlinkSync(path.join(cwd3, 'secret.txt'), path.join(cwd3, 'design/src/components/Secret.tsx'));
  const r3 = run({ from: 'design', cwd: cwd3 });
  assert.equal(r3.code, 1);
  assert.deepEqual(r3.symlinks, ['取り込み元: components/Secret.tsx']);
  assert.equal(fs.existsSync(path.join(cwd3, 'packages/ui/components/Secret.tsx')), false);
  // 取り込みが自分で書くファイル (取り込みの一覧) が symlink
  const cwd4 = uiRepo();
  const target = path.join(cwd4, 'manifest-outside.yaml');
  fs.renameSync(path.join(cwd4, 'packages/ui/.imported.yaml'), target);
  fs.symlinkSync(target, path.join(cwd4, 'packages/ui/.imported.yaml'));
  const before = fs.readFileSync(target, 'utf8');
  writeFile(path.join(cwd4, 'design/src/components/Button.tsx'), 'export const Button = () => 3;\n');
  const r4 = run({ from: 'design', cwd: cwd4 });
  assert.equal(r4.code, 1);
  assert.deepEqual(r4.symlinks, ['取り込み先: .imported.yaml']);
  assert.equal(fs.readFileSync(target, 'utf8'), before);
});

test('取り込み元の src/ や tokens/ がフォルダごと symlink で見本の外を指していても、その下のファイルを取り込まない', () => {
  // tokens/ (ルート直下) が外のフォルダを指す
  const cwd = uiRepo();
  writeFile(path.join(cwd, 'private/secret.json'), '{"token":"x"}\n');
  fs.symlinkSync(path.join(cwd, 'private'), path.join(cwd, 'design/tokens'));
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 1);
  assert.match(r.symlinks[0], /取り込み元の tokens が、symlink で別の場所を指している/);
  assert.equal(fs.existsSync(path.join(cwd, 'packages/ui/tokens/secret.json')), false);
  // src/ が外のフォルダを指す
  const cwd2 = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-srclink-'));
  writeFile(path.join(cwd2, 'elsewhere/components/Button.tsx'), 'export const Button = () => null;\n');
  fs.mkdirSync(path.join(cwd2, 'design'));
  fs.symlinkSync(path.join(cwd2, 'elsewhere'), path.join(cwd2, 'design/src'));
  const r2 = run({ from: 'design', cwd: cwd2 });
  assert.equal(r2.code, 1);
  assert.match(r2.symlinks[0], /取り込み元の src が、symlink で別の場所を指している/);
  assert.equal(fs.existsSync(path.join(cwd2, 'packages/ui/components/Button.tsx')), false);
});

test('置き場そのもの (packages/ui) や途中のフォルダ、取り込み元の src/ が symlink で別の場所を指していれば、取り込みも --adopt も --list-added も、読まず・書かずに止まる', () => {
  // packages/ui が外のフォルダを指す
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-uilink-'));
  writeFile(path.join(cwd, 'design/src/components/Button.tsx'), 'export const Button = () => null;\n');
  fs.mkdirSync(path.join(cwd, 'elsewhere'));
  fs.mkdirSync(path.join(cwd, 'packages'));
  fs.symlinkSync(path.join(cwd, 'elsewhere'), path.join(cwd, 'packages/ui'));
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 1);
  assert.match(r.symlinks[0], /packages\/ui が、symlink で別の場所を指している/);
  assert.deepEqual(fs.readdirSync(path.join(cwd, 'elsewhere')), [], '置き場の外へ書かない');
  writeFile(path.join(cwd, 'elsewhere/.imported.yaml'), 'files: []\n');
  writeFile(path.join(cwd, 'elsewhere/secret.txt'), 'token\n');
  assert.deepEqual(UI.scanAdded(cwd), { added: [], symlinks: ['.'] });
  // 途中のフォルダ (packages) が外を指す
  const cwd2 = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-pkglink-'));
  writeFile(path.join(cwd2, 'design/src/components/Button.tsx'), 'export const Button = () => null;\n');
  fs.mkdirSync(path.join(cwd2, 'elsewhere'));
  fs.symlinkSync(path.join(cwd2, 'elsewhere'), path.join(cwd2, 'packages'));
  const r2 = run({ from: 'design', cwd: cwd2 });
  assert.equal(r2.code, 1);
  assert.deepEqual(fs.readdirSync(path.join(cwd2, 'elsewhere')).filter((n) => n !== 'ui'), []);
  assert.deepEqual(fs.existsSync(path.join(cwd2, 'elsewhere/ui')) ? fs.readdirSync(path.join(cwd2, 'elsewhere/ui')) : [], [], '部品を書いていない');
  // --adopt: 見本の src/ が外のフォルダを指す
  const cwd3 = uiRepo();
  writeFile(path.join(cwd3, 'packages/ui/components/DateRange.tsx'), 'export const DateRange = () => null;\n');
  fs.renameSync(path.join(cwd3, 'design/src'), path.join(cwd3, 'moved-src'));
  fs.symlinkSync(path.join(cwd3, 'moved-src'), path.join(cwd3, 'design/src'));
  const a = UI.adopt({ from: 'design', cwd: cwd3 });
  assert.equal(a.code, 1);
  assert.match(a.error, /取り込み元の src が、symlink で別の場所を指している/);
  assert.equal(fs.existsSync(path.join(cwd3, 'moved-src/components/DateRange.tsx')), false);
  assert.equal(run({ from: 'design', cwd: cwd3 }).code, 1, '取り込みも同じに止まる');
});

test('取り込み元のルートそのものが symlink、tokens/ が空のフォルダへの symlink、--adopt の写し先の途中のフォルダが symlink のどれでも、読まず・書かずに止まる', () => {
  // 取り込み元のルート (リポの中のパス) が外を指す
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'd2imp-rootlink-'));
  writeFile(path.join(cwd, 'elsewhere/src/components/Button.tsx'), 'export const Button = () => null;\n');
  fs.symlinkSync(path.join(cwd, 'elsewhere'), path.join(cwd, 'design'));
  const r = run({ from: 'design', cwd });
  assert.equal(r.code, 1);
  assert.match(r.symlinks[0], /取り込み元 \(design\) が、symlink で別の場所を指している/);
  assert.equal(fs.existsSync(path.join(cwd, 'packages/ui')), false);
  const a = UI.adopt({ from: 'design', cwd });
  assert.equal(a.code, 1);
  assert.match(a.error, /取り込み元 \(design\)/);
  // tokens/ が空のフォルダへの symlink (列挙するファイルが無くても拒む)
  const cwd2 = uiRepo();
  fs.mkdirSync(path.join(cwd2, 'empty'));
  fs.symlinkSync(path.join(cwd2, 'empty'), path.join(cwd2, 'design/tokens'));
  const r2 = run({ from: 'design', cwd: cwd2 });
  assert.equal(r2.code, 1);
  assert.match(r2.symlinks[0], /取り込み元の tokens/);
  // --adopt: 写し先の途中のフォルダが外を指し、同じ名前のファイルが先に在る (中身が同じでも、読んで「写し済み」にしない)
  const cwd3 = uiRepo();
  writeFile(path.join(cwd3, 'packages/ui/extra/DateRange.tsx'), 'export const DateRange = () => null;\n');
  writeFile(path.join(cwd3, 'outside/DateRange.tsx'), 'export const DateRange = () => null;\n');
  fs.symlinkSync(path.join(cwd3, 'outside'), path.join(cwd3, 'design/src/extra'));
  const a3 = UI.adopt({ from: 'design', cwd: cwd3 });
  assert.equal(a3.code, 1);
  assert.deepEqual(a3.conflicts, ['extra/DateRange.tsx']);
});
