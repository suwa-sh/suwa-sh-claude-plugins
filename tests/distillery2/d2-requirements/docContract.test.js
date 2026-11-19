'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SKILL_DIR = path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-requirements');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}
const mdFiles = walk(SKILL_DIR).filter(f => f.endsWith('.md'));

test('SKILL.md の name は d2-requirements (Agent Skills 仕様: ディレクトリ名と同じ)', () => {
  const text = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  assert.match(text, /^name:\s*d2-requirements\s*$/m);
});

test('SKILL.md はイベントソーシングの廃止概念を含まない', () => {
  const text = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  for (const bad of ['events/', 'latest/', 'trigger_event', '_changes.md']) {
    assert.ok(!text.includes(bad), `SKILL.md が禁止文字列 "${bad}" を含む`);
  }
});

test('references もイベントソーシングのパス指示を含まない', () => {
  for (const f of mdFiles) {
    const text = fs.readFileSync(f, 'utf8');
    for (const bad of ['events/', 'trigger_event', '_changes.md']) {
      assert.ok(!text.includes(bad), `${path.relative(SKILL_DIR, f)} が禁止文字列 "${bad}" を含む`);
    }
  }
});

test('SKILL.md と references の相対リンクはすべて実在する', () => {
  for (const f of mdFiles) {
    const text = fs.readFileSync(f, 'utf8');
    const links = [...text.matchAll(/\]\(([^)]+)\)/g)].map(m => m[1]).filter(l => !/^(https?:|#|\$\{|mailto:)/.test(l));
    for (const link of links) {
      const target = path.resolve(path.dirname(f), link.split('#')[0]);
      assert.ok(fs.existsSync(target), `${path.relative(SKILL_DIR, f)} のリンク先が無い: ${link}`);
    }
  }
});

test('要求の担当の手順の食い違いを無くす: 委譲の単位・構成の前提の置き場・データの無いビュー (実地確認 T1 問題 16)', () => {
  const skill = fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8');
  const build = fs.readFileSync(path.join(SKILL_DIR, 'references/rdra/rdra-initial-build.md'), 'utf8');
  // 委譲の単位は、タスクプロンプトごと (本体と細目の文書で同じ)
  assert.match(skill, /委譲の単位は、タスクプロンプト 1 つにつきサブエージェント 1 つである。[^\n]*`references\/rdra-phases\/rdra-fullbuild\.md` の各フェーズの「タスク（並列実行）」が正\)。フェーズごとに 1 つのサブエージェントへまとめない。/);
  assert.match(build, /委譲の単位は、タスクプロンプト 1 つにつき subagent 1 つである/);
  // 構成の前提は、要求に残す (決定の段は、要望の入力を読まない)
  assert.match(skill, /要望に書かれた構成の前提 \([^)]*\) は、捨てずに、1 つの要求「構成の前提」の仕様として残す/);
  assert.match(skill, /決定の段は、要望の入力 \(`docs\/input\/`\) を読まずに、要求から決める。/);
  const decide = fs.readFileSync(path.resolve(SKILL_DIR, '../d2-decide/SKILL.md'), 'utf8');
  assert.match(decide, /要求の「構成の前提」の仕様 \([^)]*\) は、決定の制約として扱う。違う決定をするなら、理由を ADR に書く。/);
  assert.doesNotMatch(decide.split('## 入出力')[1].split('## 手順')[0], /docs\/input/, '決定の段の入力に、要望の入力は無い');
  // データの無いビューは作られない (スクリプトの作りと同じ)
  assert.match(skill, /データの無いビューは作られない \(状態が 1 つも無ければ `06_状態モデル\.md`、/);
  assert.match(build, /状態が 1 つも無ければ `06_状態モデル\.md` は作られない/);
  const gen = fs.readFileSync(path.join(SKILL_DIR, 'scripts/generateRdraMd.js'), 'utf8');
  assert.match(gen, /if \(model\.states\.length > 0\) \{\s*outputs\.push\(\['06_状態モデル\.md'/);
});
