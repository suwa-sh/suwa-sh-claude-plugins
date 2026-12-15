# Verifier の 2 観点

v1 の 8 観点のうち、機械のゲート (静的検査・単体・契約・UC BDD・受入・アーキテスト) で担保できるものは Verifier から外した。
残るのは「機械では判定できない意図の照合」2 つだけ。観点キーは findings の `viewpoint` に使う。
**観点 1 を前提ファイル (AssumptionRecord) を開かずに完走し、観点 2 で初めて開く** (blind join)。

## 1. uc_intent (UC の意図どおりか)

「テストが通った」ことと「UC の意図を実現した」ことは別。次を突き合わせる。

| 突き合わせ | 読むもの | 何を見るか |
|---|---|---|
| シナリオ ↔ 実行結果 | `features/<業務>/<slug>.feature`、この UC のタグを持つ別ファイルの受入シナリオ、`reports/uc-bdd.json`、`reports/acceptance-api.json` | 全シナリオが pass か。pending / skipped が無いか。受入が `not_applicable` の場合は機能のシナリオだけを確かめる。受入基準タグ (`@acceptance:`) の付いたシナリオが、UC の `acceptance_ids` がある場合はその ID、無い場合は `spec_ids` の全受入基準を覆っているか。タグが指す受入基準の本文とシナリオの期待値が一致するか |
| シナリオ ↔ 経路と副作用 | `reports/uc-bdd.json` と `reports/acceptance-api.json` の step ごとの結果 (`elements[].steps[].result.status`)、シナリオ、step 定義、変更ファイルのコード | シナリオの実行は記録していない。経路は、テストの結果とコードの読み取りで確かめる。(1) シナリオのどの step が通ったかをレポートで見る (`undefined` / `pending` / `skipped` の step があれば、その先の経路は通っていない)。(2) 通った `もし` の step が動かす入口から、コードの呼び出しを辿り、シナリオが想定する処理 (呼び出し・DB への文・発行) に届くかを確かめる。(3) Then が確かめていない副作用が無いかを、同じ経路のコードで確かめる (発行されるべきイベントを発行していない、書かれるべきテーブルに書いていない、シナリオに無い書き込みや発行をしている)。根拠には、レポートのシナリオと step、コード位置 `path:line` を書く |
| 要求 ↔ 実装 | 要求の該当行 (`docs/requirements/requirements.yaml` の spec_ids、RDRA の条件・状態)、変更ファイル一覧、コード | 業務ルールが担保される箇所を特定できるか。特定できないルールは blocker 候補。状態遷移が要求の状態表と一致するか |
| 契約 ↔ 実装 | `contracts/generated/slices/<slug>/contract-slice.json`、`reports/contract.*.json` | 契約テストが pass か。この機能が使う要素の契約テストの保留が外れているか。照合の中身を弱めていないか。契約から作るコード (生成のコマンドの出力) があるのに、使わずに直書きした型・呼び出し・表や列の名前が無いか (使い方は開発ルール) |
| ルール ↔ 実装 | `docs/rules/{common,tier-<kind>,testing}.md`、`docs/foundation/conventions.md`、`reports/static.*` | 機械で落とせないルール文 (用語・命名・エラー文言・仕様を曲げない) に反していないか。基盤の決めごと (`頼る段` に tier か integrate がある件) に従っているか |
| 画面部品 ↔ 実装 (画面を持つティア) | `docs/design/screens.yaml` の該当画面、`packages/ui/` の部品と story | 画面が、対応づいた部品と状態で組まれているか。承認済みの見本と違う表示や文言を、実装が黙って足していないか。この機能が `packages/ui/` に新しいファイルとして足した部品 (変更ファイルの一覧のうち `packages/ui/` の下) は、「足りない部品を自作している」と指摘しない。足した部品が、既にある部品と役割が重なるとき (既にある部品で組める) は指摘する。部品を、共通の置き場ではなく画面のティアのフォルダの中に自作しているときも指摘する |
| 回し直しで通ったゲート (派遣文に `回し直しで通ったゲート` があるときだけ) | 派遣文の写し (`failed_tests`・`output_tail`)、落ちたテストと、そのテストが通る経路のコード | 1 回目に落ちた理由を、コードで確かめる。同時の実行・順序・時間に左右される本体の不具合 (排他を取る順が経路で違う、トランザクションの境界、待ちの抜け) なら `kind: rerun_passed` の **blocker**。テストの側の不安定 (テストどうしが同じデータを使う、待ちが足りない) なら同じ kind の major。どちらとも特定できなければ major にして、読んだ経路と特定できない理由を `evidence` に書く。自ティアのフォルダに経路が無いテストは、`viewpoints_checked.uc_intent.note` に「回し直しで通ったゲート: 自ティアに経路なし」と書く |
| テストの質 | 単体テストとステップ定義 | 空の step、常に真になる assert、実装詳細への過剰な結合、モックで I/O を偽装した実体テスト |
| 他 UC への波及 | 呼び出し側が渡す「他 UC と共有する変更ファイル (初期候補)」、自ティアの変更ファイルを読み込んでいる側、候補に紐づく他 UC のシナリオ | 下の手順で候補を確定し、他 UC のシナリオが通る経路の振る舞い (エラーを返す順番、エラー文言、状態の変え方、応答の形) が変わっていないかをコードで確かめる。変わるものは `kind: cross_uc_change` の **major** (人レビューの判断材料。UC の意図に反しなければ blocker にしない)。候補が無ければ `viewpoints_checked.uc_intent.note` に「他 UC への波及: 該当なし」と書く |

**他 UC への波及の候補の確定** (0.1.16 実走: 返却 UC の実装で、貸出 UC の 403 と 400 の順番とエラー文言が黙って変わった):

1. 呼び出し側が渡す初期候補 (追跡表で他 UC も変更したファイル) を取る。追跡表の files は各 UC が**変更した**ファイルで、使っているファイルではない
2. 自ティアの変更ファイル (単体テスト以外。複数の UC のテストが通る共有の入口は含める。HTTP を提供するティアならテストが起こす入口、コマンドライン型なら入口のスクリプト) ごとに、`rg` でそのファイルを読み込んでいる側 (import・source など) を辿る。自 UC の変更ファイル以外から呼ばれていれば、
   呼び出し元 (他の operation やコマンドのハンドラ・ユースケース) を候補に足す。operation・コマンドと UC の対応は `contracts/uc-index.yaml` で引く
3. 候補ごとに、紐づく他 UC のシナリオを読み、経路の振る舞いが変わったかを判断する

**やらないこと**: テストの再実行。可読性・性能・運用性・耐障害性の一般論 (ルールに書かれていなければ指摘しない)。
レイアウトやスタイルの差 (受入の `@browser` シナリオが担う)。

## 2. assumption_conformance (実装者が補った前提の照合)

対象: `attempt-<n>/assumptions.<tier>.yaml` (正本は `<skills>/d2-common/references/assumption-record.md`)。
仕様に照合先が無い判断は観点 1 から原理的に落ちるため、実装者に書かせた一覧を反証対象にする。

### 手順 (blind join。順序を守る)

1. 観点 1 の完走中に、実装から読み取れる「要求・契約・ルールに根拠が無い設計判断」を候補リストとして控える。
   この時点で前提ファイルは開かない
2. 前提ファイルを開き、各要素の `id / assumption / target` だけを読む。候補リストと突合する
3. 各前提を要求・シナリオ・契約・ルール・基盤の決めごと・mode=tier の固定指示 (派遣文で渡された「実装者の固定指示」のパス) と照合し、verdict を付ける (基盤の決めごとの文書に書いてあることの復唱は `consistent`、食い違えば `contradicts`)
4. `reason / confidence / spec_refs` は verdict 確定後に補助証拠として読む
5. 各前提の `verified_category` を実装者の `category` と独立に判定する。不一致なら `kind: category_mismatch` の minor finding
6. 候補リストに残った「前提ファイルに無い黙った判断」を `V-nnn` (unlisted) として追記する (`category: null`)

### verdict と finding

| verdict | 意味 | finding (`viewpoint: assumption_conformance`、`kind` = verdict 名 / consistent は `restatement`) |
|---|---|---|
| `consistent` | 要求・契約・ルール・固定指示に明示があった (復唱) | minor `restatement` |
| `spec_absent` | 照合先が無い (真の前提) | `category` か `verified_category` が security / persistence なら major、他は minor。人レビューの入口であり blocker ではない |
| `contradicts` | 要求・契約・ルールと矛盾 | **blocker** (カテゴリ不問) |
| `unlisted` | 候補にあるが前提ファイルに無い | `V-nnn` で追記。severity は spec_absent と同じ規則 |

全 A-id に verdict を exactly-one で付け、verdict ごとに専用の finding を 1 件出して `finding_id` で結ぶ。
前提 0 件・候補 0 件なら `assumption_verdicts: []` を明示する。

## findings.yaml の形

```yaml
schema_version: "2.2"          # 2.2 = asks と upstream_issues が必須 (0.2.0〜)。2.1 = title 必須。2.0 は title 任意
uc: "register-loan"
tier: "backend-api"
attempt: 1
verified_at: "2026-09-23T10:00:00+09:00"
gates_read:                      # reports/gates.json から転記 (再実行しない)
  static: pass
  unit: pass
  contract: pass
  uc-bdd: pass
  acceptance: pass               # 受入が対象なしのときは not_applicable
viewpoints_checked:
  uc_intent: {status: done, note: "..."}
  assumption_conformance: {status: done}
assumptions_sha256: "<validateAssumptions.js record の sha256>"
assumption_verdicts:
  - id: A-001
    tier: backend-api
    assumption: "<A-001 の文をそのまま>"
    target: "<A-001 の target をそのまま>"
    category: data_format          # 実装者の分類をそのまま
    verified_category: data_format
    verdict: spec_absent
    finding_id: F-001
    evidence: "contracts/db/rdb-schema.yaml#loans に精度の定義なし"
  - id: V-001                      # Verifier が見つけた黙った判断
    tier: backend-api
    assumption: "..."
    target: "apps/backend-api/src/...:12"   # コード位置 (リポのルートからのパス:行)。ティアのフォルダは構成で変わる (リポ直下のティアなら facade/src/usecase/check.sh:12)
    category: null
    verified_category: error_handling
    verdict: unlisted
    finding_id: F-002
    evidence: "..."
assumption_verdicts_summary: {consistent: 0, spec_absent: 1, contradicts: 0, unlisted: 1}
findings:
  - id: F-001
    viewpoint: assumption_conformance
    kind: spec_absent
    assumption_id: A-001
    severity: minor
    title: "時刻精度は仕様に無い"      # 見出し。30 字以内・1 行。as-built とレビュー画面の一覧にはこれだけが載る
    target: "apps/backend-api/src/domain/loan.ts:28"
    claim: "..."                     # 何が問題か (1〜2 文)。ルールの引用や経緯は evidence に
    evidence: "..."
  - id: F-003
    viewpoint: uc_intent
    kind: rule_not_enforced
    severity: blocker
    title: "貸出上限 5 冊の判定が無い"
    target: "apps/backend-api/src/usecase/registerLoan.ts"
    claim: "条件『貸出上限 5 冊』を担保する箇所が無い"
    evidence: "docs/requirements/rdra/条件.tsv#貸出上限; reports/uc-bdd.json の「上限超過」のシナリオは全 step が passed だが、registerLoan.ts の execute に上限の判定が無い"
summary: {blocker: 1, major: 0, minor: 2}
asks: []                         # 人に聞きたいこと。形は d2-common の引き継ぎファイルと同じ (無ければ [])
upstream_issues:                 # 前のステップの問題 (要求・決定・基盤・シナリオ・契約の穴)。無ければ []
  - {id: rule-limit, target_step: requirements, blocking: false, assumption: "上限は条件の表の 5 冊のまま検証した", title: "貸出上限の数が要求に無い", detail: "条件に上限 5 冊とあるが要求の受入基準に無い", evidence: "docs/requirements/rdra/条件.tsv#貸出上限", recommended_fix: "上限 5 冊の受入基準を足す"}
```

`asks` と `upstream_issues` の書き方は `<skills>/d2-common/references/handoff.md` (検証役は findings 以外を書けないので、引き継ぎファイルの代わりに findings に持つ)。
前の段 (requirements / decide / foundation) への課題には `blocking` が要る (handoff.md「止める課題と、記憶に置く指摘」。検証を終えられるなら `false` と `assumption`。検証そのものができないときだけ `true` と `blocking_reason`)。
`upstream_issues` は handoff.md の「前のステップの課題にする線」に当たるものだけ。`spec_absent` / `unlisted` の前提は、線の 1〜3 のどれか (業務の値の欠けを含む) に当たるときだけ `upstream_issues` にも書く。当たらなければ verdict と finding に留める。

## severity の目安

- **blocker**: 要求・契約・ルール違反、ゲート不成立、前提の矛盾 (修正なしで先に進めない)
- **major**: 要求は満たすが、人レビューで判断が要る (security / persistence の前提など)
- **minor**: 可視化のみ (復唱、分類ミス、改善提案)
