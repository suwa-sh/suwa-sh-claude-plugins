<!-- 開発ルールのひな形 (d2-foundation/references/rule-templates/) に差し込む、typescript の組の断片。
     genRules.js が、対象のティアの組がこの組だけのときに、ひな形の既定の文と置き換える (印の形は genRules.js の「組ごとの出し分け」)。
     この組だけのリポの docs/rules/ は 0.4.0 までと同じ出力にしているので、文を変えると対象のリポの開発ルールが変わる。 -->

<!-- fragment:common.ui-parts -->
2. **共通 UI 部品は `packages/ui/` のみ使用**: 新規コンポーネントの自作は禁止。不足は design への変更要求を経由する。

<!-- fragment:common.checks -->
4. **formatter / linter / SAST を通過する**: コマンドは `.distillery/config.yaml` の `commands` が正。手元の速い検査は自ティアの
   `format:check` / `lint` (biome)、リポ全体のゲートは `commands.quality` (qlty: lint + SAST、medium 以上で fail)。
   整形は `qlty fmt --all` (または `biome format --write`)。**`qlty check --fix` は使わない**。指摘を消す目的で `[[exclude]]` にルールを書かない
   (無視は `[[ignore]]` / `[[triage]]`)。

<!-- fragment:testing.contract-row -->
| ③ | 契約 | 契約 (OpenAPI/AsyncAPI/RDB) から **機械生成** | `apps/<provider>/test/contract/` | contract |

<!-- fragment:testing.unit-row -->
| ④ | 単体 | 出典なし (実装者が red → green → refactor で設計) | `apps/<tier>/src/**/*.test.ts` (同居) | unit |

<!-- fragment:testing.contract-notes -->
- 提供側 (provider) の契約テストは `packages/contracts` / 契約 bundle から生成され、手で書かない。
- OpenAPI operation は examples 必須。無ければ d2-contract が停止する。

<!-- fragment:testing.unit-naming -->
`テスト対象_XXXの場合_YYYであること`。vitest では `describe('貸出登録', () => it('在庫が0の場合、貸出不可エラーを返すこと', …))` の 2 分割も可。

<!-- fragment:testing.temp-db -->
- 実 DB はテストが自前で起動・破棄する使い捨てインスタンスを使う (このサンプルは pglite。docker 不要)。
  常設サービスに接続しない。

<!-- fragment:testing.by-language -->
## TypeScript のティアの単体テスト

- 置き場: 実装と同じフォルダの `<ティアのフォルダ>/src/**/*.test.ts` (画面の部品は `*.test.tsx`)。
- 道具: vitest。`describe('貸出登録', () => it('在庫が0の場合、貸出不可エラーを返すこと', …))` の 2 分割で命名してよい。
- 実 DB を使うテストは、テスト基盤 (`packages/test-support`) の pglite のハーネスが起こす。

<!-- fragment:tier-backend.arch -->
- 層の数・名前と依存方向は ADR (アプリケーションの層の決定) が決め、アーキテストが強制する。このファイルの下の「依存の向き」「決定ごとのルール」とアーキテスト (`.dependency-cruiser.cjs`) が正 (層を固定で書かない)。

<!-- fragment:tier-worker.trace -->
- 副作用 (DB 書込・外部呼出) は tracer 経由の port にまとめ、シナリオトレースに載るようにする。

<!-- fragment:tier-mcp-server.trace -->
- 副作用を伴う tool は tracer 経由の port にまとめ、シナリオトレースに載るようにする。

<!-- fragment:tier-cli.arch -->
- 層の数・名前と依存方向は ADR (アプリケーションの層の決定) が決め、アーキテストが強制する。このファイルの下の「依存の向き」「決定ごとのルール」とアーキテスト (`.dependency-cruiser.cjs`) が正 (層を固定で書かない)。
