# UC 一覧 (use-cases.yaml) のフィールドと編集の決まり

`genUseCases.js` が、requirements.yaml と `rdra/BUC.tsv` から UC 一覧を決定論的に導出する。
LLM は、生成の後に `slug` と `spec_ids` を編集する。

```bash
node <skills>/d2-requirements/scripts/genUseCases.js
# 既定: docs/requirements/requirements.yaml  docs/requirements/rdra/BUC.tsv  docs/requirements/use-cases.yaml
```

## 各 UC のフィールド

| フィールド | 出どころ |
|---|---|
| `uc_id` | 業務・BUC・UC の canonical JSON 配列（NFC 正規化）の sha256 先頭 8 桁。衝突時は全 UC で 12 桁 |
| `business` / `buc` / `uc` | BUC.tsv の 業務 / BUC / UC 列 |
| `actors` | BUC.tsv の「アクター」関連オブジェクト |
| `tiers_hint` | 画面あり→frontend、タイマーあり→worker、常に backend（暫定ヒント。ティアは d2-decide が決める）。frontend を付けるのは、`rdra/システム概要.json` の `interface_kind` が `gui`（省略時も `gui`）のときだけ。画面を持たない製品（`cli` / `api` / `batch`）では、BUC.tsv に「画面」の行（API の応答・コマンドの出力）があっても付けない。画面を持つ製品の中の、画面を使わない UC は、その UC に「画面」の行を書かなければ付かない（SKILL.md「画面と API が混ざるプロダクト」） |
| `spec_ids` | **スクリプトはフロー（BUC）単位で候補を当てる**。LLM が UC が実現する SPEC へ絞り込む。**原則 1 件以上**（空を許す条件は下記「`spec_ids` が空の UC」）|
| `no_spec_reason` | 受入基準 0 件と確定した UC 以外で、対応する SPEC が無い理由。`spec_ids` を空にして `status: blocked` にする|
| `spec_ids_rejected` | **LLM が `spec_ids` から外した SPEC の置き場**（スクリプトは空配列を置く）。再生成で uc_id を引き継ぎ、却下済みは `spec_ids` へ戻さない |
| `acceptance_ids` / `no_acceptance_reason` | 受入基準の単位の割り当てと、割り当てが 0 件の理由。スクリプトは出さない（既存の値を uc_id で引き継ぐだけ）。形と意味は下記「acceptance_ids の欄」 |
| `slug` | **スクリプトは暫定 `uc-<uc_id>` を置く**。LLM が意味のある英語 kebab-case（`^[a-z0-9]+(-[a-z0-9]+)*$`・一意）へ差し替える |
| `status` | 既定 `planned`（`planned` / `in_progress` / `done` / `blocked`）。`no_spec_reason` を書いた UC は `blocked` |

## LLM の作業

生成後、各 UC の `slug` を英名へ、`spec_ids` を実現する SPEC へ編集する。

### `spec_ids` が空の UC

`acceptance_ids: []` と `no_acceptance_reason` で受入基準が 0 件と確定した UC は、`spec_ids` が空でも実装に進める。
`genUseCases` が警告を出すのは、受入基準が 0 件と確定しておらず、`spec_ids` が空の UC。
警告が出た UC に対応する SPEC があれば記入する。それ以外で `spec_ids` が空なら、`no_spec_reason` と `status: blocked` が必要である。
`validateUseCases` は、このいずれかの条件を満たした UC を通す。

### acceptance_ids の欄

仕様単位で割り当てる UC はこの欄を省く。
旧版からの取り込みなど、UC ごとに受入基準を指定するときや、受入基準が 0 件のときに使う。

| 項目 | 内容 |
|---|---|
| 形 | 受入基準の ID の配列。例: `[SPEC-001-01-4, SPEC-004-01-9]` |
| ID | `<SPEC-ID>-<連番>`。連番は requirements.yaml の `acceptance_criteria` の並びの 1 始まりの番号（シナリオの `@acceptance:` タグと同じ）|
| 欄が無い UC | 受入基準は、`spec_ids` の仕様が持つ全部（仕様単位）|
| 欄がある UC | 受入基準は、欄に書いた ID だけ。シナリオの網羅の検査と、完了済みの UC のやり直しを決める指紋が、この ID だけを見る |
| 複数の UC | 同じ ID を複数の UC に書ける。1 つの仕様の受入基準を複数の UC に分けられる |
| `spec_ids` との関係 | `spec_ids` は実現する仕様、`acceptance_ids` は受け持つ受入基準。ID が requirements.yaml に実在すれば、`spec_ids` に無い仕様の受入基準も割り当てられる。どの UC にも割り当てていない受入基準は一覧の検査ではエラーにしない |
| 受入基準が 0 件の UC | `acceptance_ids: []` と `no_acceptance_reason`（理由）の両方を書く（受入基準を持たない機能。例: 設定の割り当てだけの機能）。`spec_ids` は空でもよく、`status: blocked` にしない。シナリオに `@acceptance:` タグは付けない |

### 再生成で引き継がれるもの

既存の use-cases.yaml があれば、`slug`・`status`・`tiers`・`spec_ids_rejected`・`acceptance_ids`・`no_acceptance_reason` は、業務・業務ユースケース・機能の名前の組が一致する既存の行から引き継がれる。既存の行に名前の組が無い場合だけ、uc_id の一致で引き継ぐ。`tiers_hint` は引き継がず、毎回 RDRA から決め直す (手で書き換えても次の生成で戻る)。
再生成しても、LLM の編集は消えない。

`spec_ids` は、**既存値（LLM が絞った SPEC）と今回はじめて出た推定候補の和集合**になる。
SPEC を取りこぼさないためである。
`acceptance_ids` がある UC は、手で確定した `spec_ids` を引き継ぎ、推定候補は `spec_ids_added` にだけ出す。
**外した SPEC は削除せず `spec_ids_rejected` へ移す**と、再生成で候補へ戻らない。

### 新しく増えた候補の扱い

今回新規に増えた候補だけが、各 UC の `spec_ids_added` に記録される (無ければキーごと出ない)。
**LLM は `spec_ids_added` を見て採否を判断し、採用は `spec_ids` に残すか追加し、不採用は `spec_ids_rejected` へ移して `spec_ids_added` を削除する**。

`no_spec_reason` を持つ (blocked の) UC に新しい候補が付いたときは、候補は `spec_ids_added` にだけ出る。
`spec_ids` は空のままである。
採用するなら `spec_ids` に移し、`no_spec_reason` を消して `status: planned` に戻す。

### 廃止したフィールド

`carry_over` (0.1.30〜0.1.31 の UC への持ち越し) は 0.1.32 で廃止した。再生成で消えるのは想定どおりで、**手で戻さない**。
残った作業は、d2-run の要求の差分が、種類ごとの宛先に流す。

## 検証

編集後にバリデートする。

```bash
node <skills>/d2-requirements/scripts/validateUseCases.js docs/requirements/use-cases.yaml
```

チェックする内容:

- 構造 (schema-use-cases.json)
- uc_id が一意である
- slug が一意で、パターンに合う
- `spec_ids` が requirements.yaml に実在する
- `spec_ids` が原則 1 件以上ある。空を許すのは、受入基準が 0 件と確定した UC、または `no_spec_reason` があり `status: blocked` の UC
- `spec_ids_rejected` が requirements.yaml に実在し、`spec_ids` と重複しない
- `acceptance_ids` (欄がある UC だけ) の各 ID が requirements.yaml に実在し (仕様があり、連番が範囲内)、重複しない
- `acceptance_ids: []` と `no_acceptance_reason` が、両方あるか両方無い (両方ある UC は `spec_ids` が空でもよい)
