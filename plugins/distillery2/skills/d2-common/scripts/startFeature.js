#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { dirty } = require('./implPaths');
const { runDirOf, openRun, readEvents, appendEvent, effectiveBaseHead } = require('./lib/runState');

function git(root, args, required = true) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status === 0) return result.stdout.trim();
  if (required) throw new Error(result.stderr.trim() || `git ${args[0]} が失敗した`);
  return null;
}

function startFeature(root, slug) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug || '')) throw new Error('機能の slug は英数字の小文字とハイフンで指定する');
  if (root !== fs.realpathSync(git(root, ['rev-parse', '--show-toplevel']))) throw new Error('対象リポのルートを指定してください');
  const run = runDirOf(root, slug);
  // runState が使うパスに、リポの外を指すリンクや書けない形のファイルがないか、branch の作成前に確認する。
  for (const dir of [path.join(root, '.distillery'), path.dirname(run), run, ...['stages', 'reports', 'issues', 'learnings'].map((name) => path.join(run, name))]) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error(`run のパスがディレクトリでない: ${dir}`);
  }
  const eventsFile = path.join(run, 'events.jsonl');
  const stat = fs.lstatSync(eventsFile, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error(`run の記録が通常のファイルでない: ${eventsFile}`);

  const feature_branch = `feature/${slug}`;
  const base_branch = git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'], false);
  const events = readEvents(run);
  const starts = events.filter((event) => event.type === 'branch_started');
  const recorded = starts.findLast((event) => event.base_head);
  // 完了した呼び出しを繰り返しても、起点を現在の HEAD で上書きしない。
  if (base_branch === feature_branch && recorded?.feature_branch === feature_branch) {
    const baseHead = effectiveBaseHead(events);
    const resumed = events.findLast((event) => event.type === 'resumed_after_upstream' && event.base_head === baseHead);
    return { run, event: resumed || recorded };
  }
  if (starts.length) throw new Error(`branch_started がある: ${run}。「UC branch の開始と再開」の再開の手順を使う`);
  if (!base_branch || base_branch.startsWith('feature/')) throw new Error('起点は detached HEAD や feature branch を避け、開始前の branch を使う');
  if (!dirty(root).clean) throw new Error('作業ツリーに未確定の変更がある。開始前に整理してください');
  const base_head = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const upstream = git(root, ['rev-parse', '--verify', '@{upstream}^{commit}'], false);
  if (upstream && upstream !== base_head) throw new Error('起点の HEAD が upstream と一致しない');

  git(root, ['switch', '-c', feature_branch, base_head]);
  openRun(root, slug);
  const event = appendEvent(run, 'branch_started', { base_branch, base_head, feature_branch });
  return { run, event, upstream: upstream !== null };
}

if (require.main === module) {
  try {
    const [, , root, slug, ...extra] = process.argv;
    if (!root || !slug || extra.length) throw new Error('Usage: node startFeature.js <リポのルート> <slug>');
    console.log(JSON.stringify(startFeature(fs.realpathSync(root), slug)));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
