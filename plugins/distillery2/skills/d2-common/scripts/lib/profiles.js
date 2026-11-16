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
 *   tier.unit_tests[] = glob                       単体テストのファイル (ティアのフォルダからの相対。`**` はフォルダをまたぐ)。
 *                                                  足場の段の受理 (scripts/checkScaffoldChanges.js) が、単体テストとそれ以外を見分けるのに使う。
 *                                                  組が無い言語は、機械チェックの ADR の checks.tiers.<id>.test の files に書く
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
 *   package_manager = "npm"                         ティアの依存 (ティア構成の ADR の tiers[].packages) を入れる道具。無い組のティアには packages を書けない
 *   skeleton.tier = { dirs[], keep_empty?, files[] } ティアのフォルダに作るフォルダ (空なら .gitkeep を置くか) と、置くひな形
 *   skeleton.repo = { dirs[], files[], gitignore[] } リポ直下に作るフォルダ・置くひな形・.gitignore に足す行 (この組のティアがあるときだけ)
 *     files[] = { path, template (組のフォルダからの相対パス), kinds?[], not_kinds?[] (ティアの kind で絞る) }
 *   skeleton.module = "<ファイル名>"                 宣言で書けない分を持つモジュール (組のフォルダの中)。
 *     createSkeleton(ctx) → { tier(t), rootPackage(pkg), repo(), migrate(changes), check(), result(), lines(result) } (どれも省ける)、qltyPins(cwd) → [{plugin, version, add}]
 *   ci.setup[] = { name?, run } | { name?, uses, with? }  CI の準備の手順 (言語の実行環境と道具の導入。Node と npm ci は genCi.js がどの構成でも入れる)
 *   ci.strip_report[] = 正規表現                    CI では要らない、レポートを書き出す引数 (コマンドから落とす)
 *   ci.no_tests_ok[] = { when, append?, after?, prefix? }  CI でテストが 0 件のティアを落とさない足し方 (上から見て最初に when が当たったもの。
 *     append は後ろに足す引数 (after があれば、その区切りの後)。prefix は前に置くコマンド ({dir} はティアのフォルダ)。どちらも無ければそのまま)
 *   check.all_tiers_on[] = 正規表現                 コミットに含まれると全ティアを検査するファイル (リポのルートからの相対パス)
 *   qlty.plugins[] = 検査器の名前                   qlty の提案が取れないときの予備の検査器 (名前は qlty plugins list にあるもの)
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

/** ティアを組ごとにまとめる (組が出てきた順)。[{name, profile, tiers}]。組が無い言語のティアは name: null / profile: null にまとめる */
function groupByProfile(tiers, profiles = loadProfiles()) {
  const groups = [];
  for (const t of tiers || []) {
    const name = profileNameOf(t, profiles);
    let g = groups.find((x) => x.name === name);
    if (!g) { g = { name, profile: name ? profiles[name] : null, tiers: [] }; groups.push(g); }
    g.tiers.push(t);
  }
  return groups;
}

/** 組のフォルダの中のファイルの絶対パス (ひな形・モジュール) */
function profilePath(name, rel) {
  const base = path.join(PROFILES_DIR, name);
  const p = path.resolve(base, rel);
  if (p !== base && !p.startsWith(base + path.sep)) throw new Error(`profile ${name}: 組のフォルダの外を指している: ${rel}`);
  return p;
}

/** 組のモジュール (profile.json の skeleton.module)。無ければ null */
function profileModule(profile) {
  const file = profile && profile.skeleton && profile.skeleton.module;
  return file ? require(profilePath(profile.name, file)) : null;
}

module.exports = { PROFILES_DIR, loadProfiles, profileNameOf, profileOf, tierDir, groupByProfile, profilePath, profileModule };
