#!/usr/bin/env node
// reviewStep.js のテスト用の代役 (codex-review-job.sh と同じ start / status / result / cancel の口)。
// FAKE_MODE: done (2 回目の status で done) / stuck / nostart / badresult / partialresult (途中まで書いて失敗) / emptyresult (形の崩れた結果) / locked (1 回目の start を別のジョブのロックで断る) / finishing (終わり際: status は stuck、cancel は「完了済み」の exit 3)。FAKE_LOG に呼ばれた口を 1 行ずつ追記する
'use strict';
const fs = require('node:fs');
const [cmd, a1, a2] = process.argv.slice(2);
const mode = process.env.FAKE_MODE || 'done';
const finishing = mode === 'finishing' || mode === 'invalid-late';
const log = process.env.FAKE_LOG;
if (log) fs.appendFileSync(log, `${cmd} ${process.env.CODEX_REVIEW_TIMEOUT_SECONDS || ''}\n`);
const RESULT = `| # | 観点 | 判定 | 該当指摘 | 一言根拠 |
|---|------|------|---------|---------|
| P1 | 要望との縦の整合 | FAIL | 指摘 1 | 出し直しが無い |
| P2 | UC の抜け | CONCERN | 指摘 2 | 一覧が無い |
| P3 | USDM と RDRA の横の整合 | PASS | — | 照合した |
| P4 | 受入基準の確かめやすさ | PASS | — | 照合した |
| P5 | 決定との食い違い | PASS | — | 決定の記録がまだ無い |

### 指摘 1
- **perspective**: P1
- **対象**: docs/requirements/
- **severity**: high
- **claim**: 出し直しの UC が無い
- **evidence**: UC 一覧に出し直しの行が無い
- **why_raised**: 出し直しの要求が実装に渡らない

### 指摘 2
- **perspective**: P2
- **対象**: docs/requirements/
- **severity**: medium
- **claim**: 自分の申請の一覧が無い
- **evidence**: UC 一覧に自分の申請を探す行が無い
- **why_raised**: 申請者が申請の状態を確かめられない

(3) below-threshold
なし
`;
if (cmd === 'start') {
  if (mode === 'nostart') { console.error('codex companion not installed'); process.exit(2); }
  const starts = log ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('start')).length : 1;
  if (mode === 'locked' && starts <= 1) { console.error('another Codex review job is active in this workspace: task-other'); process.exit(1); }
  console.log('task-fake-1');
} else if (cmd === 'status') {
  const n = log ? fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('status')).length : 2;
  const verdict = mode === 'stuck' ? 'healthy' : finishing ? 'stuck' : (n >= 2 ? 'done' : 'healthy');
  console.log(JSON.stringify({ job_id: a1, verdict }));
} else if (cmd === 'result') {
  if (mode === 'badresult') { console.error('output contract mismatch'); process.exit(1); }
  if (mode.startsWith('invalid-')) {
    const invalid = `${a2}.invalid.md`;
    const multiline = RESULT.replace('- **evidence**: UC 一覧', '- **evidence**:\n  - UC 一覧');
    const output = mode === 'invalid-incomplete' ? multiline.replace(/^- \*\*why_raised\*\*:.*\n/m, '')
      : mode === 'invalid-unchecked' ? multiline.replace('| FAIL |', '| UNCHECKED |') : multiline;
    fs.writeFileSync(invalid, output);
    console.error(`Invalid result preserved at: ${fs.realpathSync(invalid)}`);
    console.error(`Codex result does not satisfy the review output contract: ${a1}`);
    process.exit(1);
  }
  if (mode === 'partialresult') {
    fs.writeFileSync(a2, '書きかけの結果\n');
    console.error('回収の途中で失敗');
    process.exit(1);
  }
  fs.writeFileSync(a2, mode === 'emptyresult' ? 'レビューできませんでした\n' : RESULT);
  console.log(a2);
} else if (cmd === 'cancel') {
  if (finishing) { console.error('job completed before cancellation; recover it with result: task-fake-1'); process.exit(3); }
  console.log('cancelled');
}
