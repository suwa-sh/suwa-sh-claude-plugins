# 人レビュー (review 段階)

実装を人が確認し、承認を記録する段階である。

| 順 | すること |
|---|---|
| 1 | 材料を集める |
| 2 | 前提の根拠の hash を算出する |
| 3 | 確認ページを作る |
| 4 | 回答に応じて、戻すか、止めるか、承認を記録する |
| 5 | 回答を記録する |

1. 材料: `reports/gates.json` (static の `advisory` があれば依存の脆弱性として載せる)、回し直しで通ったゲートの写し `reports/gates.failed-<n>.json` (あれば、1 回目に落ちたゲートとテスト名を「回し直しで通った検査」として載せる。検証役の指摘 `rerun_passed` と並べる)、全ティアの findings (major / minor。「他 UC への波及」の `cross_uc_change` を含む)、AssumptionRecord と verdict、`issues/`、
   contract の done の `contract_changes` のうち「他の UC にも効く変更」(`also_used_by` の付いた own、`other_uc`、`shared`)
2. `node <skills>/d2-implement/scripts/validateAssumptions.js review <run>/attempt-<n> --uc <slug> --attempt <n> --tiers <関与ティア> --save-evidence .distillery/logs/reviews/<slug>-evidence.json` で、前提の材料を 1 回で集め、根拠の hash を控える (控えは git 管理外。確認ページを作る起動と、承認を記録する起動が分かれても比べられる。関与ティアのどれかに前提か検証の結果が無ければ失敗する。全ティアの `record` と `verdicts` を回し直し、`assumption_evidence_sha256`、前提ごとの `required` (回答必須か) と `recommended` (推奨)、findings の一覧を返す。自分で集計しない)
3. human-html-review で確認ページを作る (auto でも必ず人に返す)。recommend では、この段の確認ページを作らない: 下の問いに推奨で答えて 5 のとおり記録し、起動の最後のまとめのページに載せる。確認ページの置き場と、止まるときの控えは routing.md「確認ページの置き場と、止まった後の再開」にある。問いの順:
   - 何を作ったか (シナリオの結果、ゲートの結果)
   - **回答必須の前提** (verdict が spec_absent / unlisted で、category か verified_category が security / persistence のもの)。
     1 件ずつ「承認 / 実装を直す / 要求を直す」を選ばせる (推奨: 検証役の verdict が `contradicts` でなければ承認、`contradicts` なら実装を直す)
   - 回答任意の前提 (未回答は auto_confirmed)
   - Verifier の major / minor と issues (戻し先の案を添える)、レビューで反証した指摘と直した指摘、人に返す問い
   - 他の UC にも効く変更 (共有の契約の生成物と、前の UC の振る舞いが変わる箇所)
   - 判断: 「この実装で進めてよいか」
4. 回答を受けたら:
   - 「実装を直す」が 1 件でもあれば `review_rejected {rejected_assumptions}` を記録し、`rewind <run> implementation` で該当ティアを tier に戻す
   - 「要求を直す」があれば `issues/` に下書き (`target_step: requirements`) を書き、routing.md「上流で止めるとき」の手順で止める
     (review は done にしない。要求の差分が課題を反映した後、写し直して scenario から続ける)
   - 承認なら、2 の `validateAssumptions.js review` を、`--save-evidence` の代わりに `--expect-evidence .distillery/logs/reviews/<slug>-evidence.json` を付けてもう一度回す。
     exit 1 (値が違う・控えが無い) なら承認を記録せず verify から再実行する。同じ起動で 2 回計算した値どうしを比べない (確認ページの後の変更を見逃す)。
     exit 0 (`evidence_matches: true`。`assumption_evidence_sha256` が、確認ページを作ったときに控えた値と同じ) を確かめてから
     `review_approved {assumption_decisions[], assumption_evidence_sha256, gates_result, head}` を記録する
5. 回答は `events.jsonl` と決めたことの記録 (`decisionLog.js add --run <run> --page page:review:...`) に記録する (review-notes ファイルは持たない)

## review_approved に書く値

| 値 | 書き方 |
|---|---|
| `head` | 承認した時点の `git rev-parse HEAD`。main マージ 1 の人の修正の判定に使う |
| `assumption_decisions` | 2 の `assumptions` の全件を 1 件ずつ `{tier, id, decision, required}` で書く。回答必須で承認したものは `decision: confirmed`、回答任意で未回答のものは `decision: auto_confirmed` |
| `assumption_decisions` の `by` | 承認 (`decision: confirmed`) には `by: human | recommended` を付ける: 人が答えたら `human`、推奨で進めるモードで推奨案を採ったら `recommended` |

実装の記録がこの値で「人が承認」と「推奨案で承認」を書き分ける。
