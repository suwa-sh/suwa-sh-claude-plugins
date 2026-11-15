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
 *   trace = 実行の記録 (as-built の図の元。形は d2-asbuilt/references/asbuilt-format.md) を、その言語でどう取るか
 *     trace.mode        "external"   = 外付け。対象のコードを変えず、テストの土台が対象のコマンドを起動するときの環境変数に trace.env を足す
 *                       "in-process" = 対象のプロセスの中で、テストの土台の部品が書く (typescript は packages/test-support の tracer)
 *     trace.env         外付けのときに足す環境変数。値の中の {profile_dir} は、この組のフォルダの絶対パスに置き換わる。
 *                       書き込み先などの実行ごとの値 (bash の組なら D2_TRACE_FILE / D2_TRACE_SCENARIO / D2_TRACE_TIERS) は、
 *                       土台が別に足す (変数の一覧は、trace.env が指すファイルの冒頭)
 *     trace.min_version 外付けの計装が動く最低の版 (人が読む文字列)。満たさない環境では、計装は何もしない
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
