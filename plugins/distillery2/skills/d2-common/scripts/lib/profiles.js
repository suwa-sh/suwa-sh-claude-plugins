'use strict';
/**
 * profiles.js — 言語ごとの組 (profile) を読む (0.5.0)
 *
 * 組は「その言語の道具の既定」をまとめたもの。置き場は skills/d2-common/profiles/<名前>/profile.json。
 * ティアの組は、ティア構成の ADR の tiers[].profile、無ければ tiers[].lang と同じ名前の組。
 * 同じ名前の組が無い言語には既定が無く、機械チェックの ADR にすべての観点を {cmd} か none で書く。
 *
 * profile.json の形:
 *   name, description, aliases[] (言語の別の書き方。小文字)
 *   tier.tools.<観点>.<道具> = { cmd, report? }   観点: format / lint / build / test / contract / security
 *   tier.defaults.<観点> = 道具の名前 | "none" | (security は) 道具の名前の配列
 *   repo.tools.<観点>.<道具> = { cmd }             観点: format
 *   repo.defaults.<観点> = 道具の名前 | "none"      観点: format / arch
 *   arch.text = 依存の向きを文字で検査するための、その言語の読み方 (無い組の言語は、検査の道具に text を選べない。
 *               d2-foundation/scripts/genArchTests.js が scripts/arch-text-check.mjs に埋め込む)
 *     files[] / exclude[]  対象のファイルと外すファイルの glob (ティアのフォルダからの相対)
 *     comment              コメントだけの行の正規表現 (定義・読み込み・参照を拾わない)
 *     definitions[]        関数などの定義の正規表現 (1 つ目の括弧が名前)
 *     reference            参照として数える識別子の正規表現 (行の中の一致をすべて拾い、定義の名前と突き合わせる)
 *     imports[]            読み込み文の正規表現 (1 つ目の括弧が、読み込み先から行末まで。先頭の 1 語を読み込み先にする)
 *     self_dir[]           「自分のフォルダ」を表す書き方 (読み込み先の先頭に来る文字列)
 *     dynamic              読み込み先が変数入りかを見分ける正規表現 (変数入りは、固定の末尾をファイルのパスの末尾と突き合わせる)
 *     ignore_marker        この文字列をコメントに書いた読み込み文は検査しない (同じ行か、すぐ上のコメント行)
 *
 * cmd の中の {dir} はティアのフォルダ (リポのルートからの相対パス)、{name} はその末尾の名前、{report} はレポートの出力先に置き換わる。
 */
const fs = require('node:fs');
const path = require('node:path');

const PROFILES_DIR = path.resolve(__dirname, '../../profiles');

let cache = null;
/** 同梱の組をすべて読む ({名前: profile}) */
function loadProfiles(dir = PROFILES_DIR) {
  if (dir === PROFILES_DIR && cache) return cache;
  const out = {};
  if (fs.existsSync(dir)) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const p = path.join(dir, e.name, 'profile.json');
      if (!fs.existsSync(p)) continue;
      const prof = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (prof.name !== e.name) throw new Error(`profile の name (${prof.name}) がフォルダ名 (${e.name}) と違う: ${p}`);
      out[e.name] = prof;
    }
  }
  if (dir === PROFILES_DIR) cache = out;
  return out;
}

/** ティアの組の名前 (profile → lang → 既定 typescript)。同梱に無い名前は null (組なし) */
function profileNameOf(tier, profiles = loadProfiles()) {
  const want = String((tier && (tier.profile || tier.lang)) || 'typescript').toLowerCase();
  if (profiles[want]) return want;
  // 言語の別の書き方 (ts、sh など) は、組の aliases で受ける
  const hit = Object.values(profiles).find((p) => (p.aliases || []).includes(want));
  return hit ? hit.name : null;
}

/** ティアの組 (無ければ null) */
function profileOf(tier, profiles = loadProfiles()) {
  const name = profileNameOf(tier, profiles);
  return name ? profiles[name] : null;
}

/** ティアのフォルダ (リポのルートからの相対パス)。ADR の dir をそのまま使い、無ければ apps/<id> */
function tierDir(tier) {
  const d = tier && tier.dir ? String(tier.dir).replace(/^\.\//, '').replace(/\/+$/, '') : '';
  return d || `apps/${tier.id}`;
}

module.exports = { PROFILES_DIR, loadProfiles, profileNameOf, profileOf, tierDir };
