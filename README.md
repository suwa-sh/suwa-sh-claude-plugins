# suwa-sh-claude-plugins

Claude Code のカスタムプラグイン集。

## インストール

Claude Code で以下を実行:

```
/plugin marketplace add suwa-sh/suwa-sh-claude-plugins
```

## プラグイン一覧

| プラグイン | 説明 | インストール |
|-----------|------|-------------|
| [cc](./plugins/cc/) | Claude Code 運用支援。セッション間コンテキスト自動引き継ぎ（`cc-handover`）と、ghq管理リポジトリでGhosttyスプリットにClaude Codeセッションを起動（`cc-launch-claude`）の2スキル | `/plugin install cc@suwa-sh-claude-plugins` |
| [distillery](./plugins/distillery/) | 要望テキストから要件定義・アーキ・インフラ・デザインシステム・仕様までを蒸留生成（RDRA/USDM/NFR パイプライン）。[出力サンプル](samples/distillery)。[distillery2 への乗り換え](plugins/distillery/README.md#distillery2-への乗り換え) | `/plugin install distillery@suwa-sh-claude-plugins` |
| [ddd](./plugins/ddd/) | ドメイン駆動設計の実装常用（値オブジェクト/振る舞いを持ったenum/集約/貧血回避）とアーキ設計（境界づけられたコンテキスト/サブドメイン/コンテキストマップ）の2スキル。増田亨・little_hands・Fowler ベース | `/plugin install ddd@suwa-sh-claude-plugins` |
| [distillery-impl](./plugins/distillery-impl/) | distillery の仕様書を入力に実装を回す実装ハーネス。契約駆動 codegen + 4 段テスト先行（ATDD/UC BDD/tier BDD/TDD）+ tier 並走実装 + 別モデル Verifier の反証 + ファイル駆動の冪等再開。[distillery2 への乗り換え](plugins/distillery-impl/README.md#distillery2-への乗り換え) | `/plugin install distillery-impl@suwa-sh-claude-plugins` |
| [distillery2](./plugins/distillery2/) | 要求、決定、基盤、機能の実装を 1 つのプラグインで進める。distillery や distillery-impl のプロジェクトは、成果物を引き継いで乗り換えられます。[乗り換えの前提と手順](plugins/distillery2/README.md#旧版からの乗り換え) | `/plugin install distillery2@suwa-sh-claude-plugins` |
| [toolbox](./plugins/toolbox/) | 汎用ワークフロースキル集。クロスモデル外部レビュー収束ループ（`review-refute-loop`）、ヒトの判断待ちページを図と表で作る（`human-html-review`）、Codex → Grok → AGY の画像生成/編集（`codex-imagen`）、中ハーネス = portable core + 製品別 adapter の展開・適用・検査（`mid-harness`）。今後も汎用スキルを追加予定 | `/plugin install toolbox@suwa-sh-claude-plugins` |

## npx skills でのインストール（Claude Code 以外のエージェントにも）

[vercel-labs/skills](https://github.com/vercel-labs/skills) 経由で、Cursor / Codex / Gemini CLI などでも各スキルを個別に利用できます。

```bash
# 収録スキルを一覧
npx skills add suwa-sh/suwa-sh-claude-plugins --list

# 個別インストール（例: ddd-tactical-implementation を Claude Code へ）
npx skills add suwa-sh/suwa-sh-claude-plugins --skill ddd-tactical-implementation -a claude-code

# すべて入れる
npx skills add suwa-sh/suwa-sh-claude-plugins --all
```

`npx skills` は SKILL.md 単位でスキルをコピーします（スキルディレクトリ内の `scripts/` / `references/` も同梱）。一方で hooks 配線やスキル間連携といったプラグイン機構は引き継がれないため、プラグインごとの対応状況は次の通りです。

| プラグイン | npx skills | 備考 |
|-----------|:---------:|------|
| ddd | ✅ 完全対応 | 自己完結（references のみ参照） |
| cc | ⚠️ プラグイン推奨 | `cc-launch-claude` は依存チェックスクリプト同梱で対応。`cc-handover` は `/cc-handover` 手動実行は可能だが、自動引き継ぎ（hooks）は Claude Code プラグイン形式が必要 |
| distillery | ⚠️ プラグイン推奨 | スキル間が `${CLAUDE_PLUGIN_ROOT}` のクロス参照で密結合したパイプラインのため、スキル単位配布では連携が解決できない |
| distillery-impl | ⚠️ プラグイン推奨 | オーケストレータがサブエージェント + skill 呼び出しで各 stage を運転するため、スキル単位配布では連携が解決できない |
| toolbox | ✅ 完全対応 | 各スキルが scripts / references 同梱で自己完結（パス解決はスキル読込時の Base directory 基準）。`human-html-review` は [diagram-design](https://github.com/cathrynlavery/diagram-design) スキルがあれば図の描き方に利用（任意。無ければ同梱の最小ルールで描く） |

> 全機能を使うには、上記「インストール」のプラグイン形式（`/plugin marketplace add`）を推奨します。

## バージョンとリリース

- 各 plugin のバージョン正本は `plugins/<name>/.claude-plugin/plugin.json` の `version`(semver)のみ。
  SKILL.md 等への埋め込みはしない(skill は実行時に `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json` から読める)
- **リリース手順**: `version` を bump → commit → push → `claude plugin marketplace update` →
  **`claude plugin uninstall` → `install`**(install のみは no-op)。作業手順の正本は CLAUDE.md
  「プラグイン開発プロセス」。
  version を宣言した plugin は install cache がバージョン名ディレクトリになるため、**bump を忘れると
  古い cache が使われ続ける**(bump がリリースの一部)
- 成果物への provenance: 生成物(distillery-impl の done ファイル等)には `{skill}@{version}` /
  `generated_by: {plugin}@{version}` を刻み、どの版のスキル群が作ったかを成果物から追えるようにする

## ライセンス

[MIT License](./LICENSE)

### dist-specの参照と契約

新規specはRDRA latestの条件・状態と、design latestのStorybookを正本として参照します。
データフロー・分岐つきシーケンス・技術条件・画面のAPI接続をspecに残します。
OpenAPIは人が編集する分割YAMLからbundle/UC sliceを生成します。不足は `source: distillery-spec` の変更要求としてpipelineへ還流し、未解決のドラフトはlatestへ昇格しません。
分割契約のローカル検証は `npm ci` 後に実行してください（Redocly CLIを固定）。

AsyncAPIもoperation/channel/message/schemaを分割して人が編集し、bundleとUC sliceを生成します。
RDBはarch latestのサブドメイン所有索引からdomain正本・必要な外部列へ段階的に読み込みます。
全体bundleは検証とcodegenの入力です。この分割は物理DBの分割を意味しません。
[公開pipelineサンプル](samples/distillery/pipeline/README.md)を参照してください。

### spec本文と還流の記録

spec本文は具体的な変更提案を採用した場合のシステムの振る舞いを記述します。
生成状態と採用状況は本文外のレビュー記録で管理します。
還流後は更新されたlatestと照合し、同じ案が採用された場合は本文を維持します。
tier仕様は条件と結果の表、処理順序のリスト、必要なシーケンス図を使い、日本語のテクニカルライティング規範に従います。

## 開発時のテスト

`npm ci` の後、`npm test` で全pluginとplugin間連携のテストを実行します。
plugin・skill単位の実行方法とfixtureの配置は[テストの案内](tests/README.md)を参照してください。
