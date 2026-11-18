'use strict';
// 0.5.0: 言語が混ざる構成 (画面 + 別の言語のバックエンド) の実地確認で見つかった問題の直しのうち、
// 手順書の決まりと、ほかのテストのファイルに置き場の無い振る舞いを固定する
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const PLUGIN = path.resolve(__dirname, '../../../plugins/distillery2');
const SKILLS = path.join(PLUGIN, 'skills');
const raw = (rel) => fs.readFileSync(path.join(PLUGIN, rel), 'utf8');

function g(root, ...args) { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function w(root, rel, text) { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); }
function commitAll(root, msg) { g(root, 'add', '-A'); g(root, 'commit', '-q', '-m', msg); return g(root, 'rev-parse', 'HEAD'); }
function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-mixed-'));
  g(root, 'init', '-q', '-b', 'main');
  g(root, 'config', 'user.email', 't@example.com');
  g(root, 'config', 'user.name', 't');
  w(root, '.gitignore', '.distillery/logs/\n');
  return root;
}
const node = (root, script, ...args) => spawnSync(process.execPath, [path.join(SKILLS, script), ...args], { cwd: root, encoding: 'utf8' });

test('要求の直しの後は決定の記録の索引が古くなる (basis が要求の commit を指す)。直しの commit の後に作り直せば鮮度の検査が通る。手順書はこの作り直しと検査を必須にする', () => {
  const root = repo();
  w(root, 'docs/requirements/requirements.yaml', 'requirements: []\n');
  w(root, 'docs/adr/0001-tier-structure.md', '---\nid: "0001"\ntitle: ティア構成\nstatus: accepted\n---\n# ティア構成\n');
  commitAll(root, 'req and decide');
  const INDEX = ['d2-decide/scripts/genAdrIndex.js', 'docs/adr', 'docs/adr/index.md', 'requirements=docs/requirements'];
  assert.equal(node(root, ...INDEX).status, 0);
  commitAll(root, 'decide: index');
  assert.equal(node(root, ...INDEX, '--check').status, 0);
  // 要求の直し
  w(root, 'docs/requirements/requirements.yaml', 'requirements: []\n# 直した\n');
  commitAll(root, 'req: feedback');
  assert.equal(node(root, ...INDEX, '--check').status, 1, '要求の直しの commit の後は、索引が古い');
  assert.equal(node(root, ...INDEX).status, 0);
  commitAll(root, 'req: feedback (adr index)');
  assert.equal(node(root, ...INDEX, '--check').status, 0);

  const doc = raw('skills/d2-run/references/stage-requirements.md');
  assert.match(doc, /決定の記録の索引 \(`docs\/adr\/index\.md`\) があれば、この commit の後に作り直して、もう 1 つ commit する/);
  assert.match(doc, /`node <skills>\/d2-decide\/scripts\/genAdrIndex\.js docs\/adr docs\/adr\/index\.md requirements=docs\/requirements` → `git add -- docs\/adr\/index\.md` → `req: feedback \(adr index\)` で commit/);
  assert.match(doc, /受理: `node <skills>\/d2-decide\/scripts\/genAdrIndex\.js docs\/adr docs\/adr\/index\.md requirements=docs\/requirements --check` が exit 0 \(exit 1 のまま main へ確定しない\)/);
});
