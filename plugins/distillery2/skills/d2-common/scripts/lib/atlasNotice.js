'use strict';
/**
 * atlasNotice.js — 「どう動くか」の案内の文 (正本はここだけ)
 *
 * distillery2 は、シナリオの実行を記録しない。入口からの呼び出しと読み書きは、機能ごとの実装の記録に載せず、
 * main に取り込んだ後のコードを as-built-atlas (別の道具) で分析して見る。
 * 機能ごとの実装の記録 (docs/as-built/<業務>/<UC>/index.md) の「どう動くか」の節には、この案内だけを置く。
 * as-built-atlas の使い方は、ここにも手順書にも書かない (as-built-atlas の文書が正)。
 */

/** 節の見出し (`## ` に続く文字列) */
const HOW_IT_WORKS_HEADING = 'どう動くか (案内)';

/** 案内の文 (1 行 = 1 文) */
const ATLAS_NOTICE_LINES = [
  '入口からの呼び出しと読み書きは、この記録に載せない。',
  'main に取り込んだ後のコードを as-built-atlas で分析して見る (distillery2 の流れには入らない)。',
];

module.exports = { HOW_IT_WORKS_HEADING, ATLAS_NOTICE_LINES };
