#!/usr/bin/env node
/**
 * prereq.js — d2-run の起動の最初に、前提 (使うスキルと、リポの中ハーネス) がそろっているかを確かめる。読むだけで、何も書かない
 *
 * Usage:
 *   node prereq.js <root>
 *   出力: JSON 1 行 {ok, next, skills[{name, required, found, trusted}], harness{applied, missing[], untracked[]}}
 *     skills[].trusted: 利用者の側の場所 (リポの外) にあるスキルのフォルダ。進行役がスクリプトを実行するのは、このフォルダのものだけ
 *       (リポの中に置かれたスクリプトを、確認なしで実行しない。found がリポの中だけなら trusted は null)
 *     harness.untracked: 在るが今の commit (HEAD) に入っていないファイル (展開の途中で切れた。stage しただけも含む。展開の続きから commit までやり直す)
 *     next: ok (そろっている) | install-skills (要るスキルが無い。入れ方を示して止まる) | mid-harness-init (リポに中ハーネスが無い。mid-harness の init を回す)
 *
 * 前提:
 *   スキル (toolbox プラグイン):
 *     human-html-review  要る。人への確認ページを作る
 *     mid-harness        要る。リポに中ハーネス (AGENTS.md・docs/ の入口・エージェントの記憶 .agents/memory/) を展開する
 *     review-refute-loop 無くても進む。別系統のモデルのレビューの runner。無ければ同じモデルで代わりにレビューする (reviewStep.js の unavailable)
 *   リポの中ハーネス (mid-harness が展開したもの): .agents/harness.yaml・.agents/memory/index.md・AGENTS.md・docs/README.md
 *     どの段でも、担当は docs/ と .agents/memory/ を読み書きできる前提で動く (まだ直していない前の段への指摘は .agents/memory/upstream-notes/ に置く)
 *
 * スキルを探す場所 (上から): 環境変数 D2_SKILL_DIRS (区切りは OS のパス区切り。テスト用) / <root>/.agents/skills / <root>/.claude/skills /
 *   ~/.agents/skills / ~/.claude/skills / ~/.claude/plugins/cache/<marketplace>/<plugin>/<版>/skills
 *
 * 終了コード: 0 = そろっている / 1 = そろっていない / 2 = 引数の誤り
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SKILLS = [
  { name: 'human-html-review', required: true },
  { name: 'mid-harness', required: true },
  { name: 'review-refute-loop', required: false },
];
const HARNESS_FILES = ['.agents/harness.yaml', '.agents/memory/index.md', 'AGENTS.md', 'docs/README.md'];

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const ls = (p) => { try { return fs.readdirSync(p); } catch { return []; } };

/** スキルの置き場の候補 (skills/ の親まで。存在するものだけ) */
function skillRoots(root, { repo = true } = {}) {
  const home = os.homedir();
  const out = [];
  for (const d of String(process.env.D2_SKILL_DIRS || '').split(path.delimiter).filter(Boolean)) out.push(d);
  // repo: false は、見つけたスキルのスクリプトを実行する用途 (リポの中に置かれたスクリプトを、確認なしで実行しない)
  if (repo) out.push(path.join(root, '.agents', 'skills'), path.join(root, '.claude', 'skills'));
  out.push(path.join(home, '.agents', 'skills'), path.join(home, '.claude', 'skills'));
  const cache = path.join(home, '.claude', 'plugins', 'cache');
  // 同じプラグインの版が複数残っているときは、新しい版を先に見る (見つけたフォルダのスクリプトを、進行役が実行する)
  const verKey = (v) => v.split('.').map((n) => String(Number(n) || 0).padStart(6, '0')).join('.');
  for (const mk of ls(cache)) for (const plugin of ls(path.join(cache, mk))) {
    for (const ver of ls(path.join(cache, mk, plugin)).sort((x, y) => (verKey(x) < verKey(y) ? 1 : -1))) out.push(path.join(cache, mk, plugin, ver, 'skills'));
  }
  return out.filter(isDir);
}

/** 利用者の側の場所 (ホームのスキル置き場・プラグインの置き場・D2_SKILL_DIRS) にあるスキルのフォルダ。無ければ null。リポの中は見ない */
function trustedSkillDir(root, name) {
  return skillRoots(path.resolve(root), { repo: false }).map((r) => path.join(r, name)).find((d) => fs.existsSync(path.join(d, 'SKILL.md'))) || null;
}

function check(rootArg) {
  const root = path.resolve(rootArg);
  const roots = skillRoots(root);
  const skills = SKILLS.map((s) => {
    const hit = roots.map((r) => path.join(r, s.name)).find((d) => fs.existsSync(path.join(d, 'SKILL.md')));
    // trusted: 利用者の側の場所にあるフォルダ (進行役がスクリプトを実行してよいのは、こちらだけ)
    return { ...s, found: hit || null, trusted: trustedSkillDir(root, s.name) };
  });
  const missing = HARNESS_FILES.filter((f) => !fs.existsSync(path.join(root, f)));
  // 展開の途中で切れた状態 (ひな形はあるが commit していない) を、そろっていると見ない。git のリポでなければ見ない
  const tracked = (f) => spawnSync('git', ['cat-file', '-e', `HEAD:${f}`], { cwd: root, stdio: 'ignore' }).status === 0;
  const inGit = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, stdio: 'ignore' }).status === 0;
  const untracked = inGit ? HARNESS_FILES.filter((f) => !missing.includes(f) && !tracked(f)) : [];
  const harness = { applied: missing.length === 0 && untracked.length === 0, missing, untracked };
  const lacking = skills.filter((s) => s.required && !s.found);
  const next = lacking.length ? 'install-skills' : (harness.applied ? 'ok' : 'mid-harness-init');
  return { ok: next === 'ok', next, skills, harness };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0].startsWith('--')) { console.log(JSON.stringify({ ok: false, error: 'prereq.js <root>' })); process.exit(2); }
  const out = check(args[0]);
  console.log(JSON.stringify(out));
  process.exit(out.ok ? 0 : 1);
}

module.exports = { check, trustedSkillDir, SKILLS, HARNESS_FILES };
