'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { loadProfiles } = require(path.resolve(__dirname, '../../../plugins/distillery2/skills/d2-common/scripts/lib/profiles'));

test('0.5.0 組の CI の準備: 実行ファイルをダウンロードする手順は、SHA-256 を確かめてから入れる (確かめずに /usr/local/bin へ直接書かない)', () => {
  for (const prof of Object.values(loadProfiles())) {
    for (const step of (prof.ci && prof.ci.setup) || []) {
      const run = String(step.run || '');
      if (!/\b(curl|wget)\b/.test(run)) continue;
      assert.match(run, /sha256sum -c/, `${prof.name}: ダウンロードの後にハッシュを確かめる`);
      assert.doesNotMatch(run, /(curl|wget)[^\n]*-o\s+\/usr\/local\/bin\//, `${prof.name}: ダウンロードを直接 /usr/local/bin に書かない`);
      assert.doesNotMatch(run, /(curl|wget)[^\n]*\|\s*(sudo\s+)?(sh|bash)\b/, `${prof.name}: ダウンロードをそのまま実行しない`);
    }
  }
});
