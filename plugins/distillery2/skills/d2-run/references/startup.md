# 起動シーケンスの細目

d2-run の本体 (SKILL.md) の「起動シーケンス」の手順 0 と 2〜5 の細目である。

## 乗り換えの判定

起動して最初に `node <skills>/d2-adopt/scripts/adoptionState.js detect --repo .` を回す (読むだけ。JSON 1 行)。
起動の引数に `source=<仕様の置き場>` があれば、その値を `--source` に渡す。

| 結果の `action` | すること |
|---|---|
| `normal` | 手順 0 を行う |
| `adopt` | [d2-adopt](../../d2-adopt/SKILL.md) に判定結果を渡し、手順 1 から始める |
| `resume` | [d2-adopt](../../d2-adopt/SKILL.md) に判定結果を渡し、`next` が示す続きへ進む。取りやめの途中は `node <skills>/d2-adopt/scripts/adoptionState.js abort --repo .` を再実行する |
| `stop` (exit 1) | 旧版の YAML ライブラリが見つからない場合は [乗り換えの手順 1](../../d2-adopt/references/flow.md#1-点検と範囲の確認) の導入と再判定を行う。ほかの場合は `errors` の理由を示して止まる |

乗り換えでは `normal` 用の手順 0 へ入らず、確認ページ 1 の承認を待つ。
書き込み先を絞って起動する場合は、対象リポと同じ親ディレクトリに `adoptionState.js workspace` が用意する [リポ外の作業用の置き場](../../d2-adopt/references/scripts.md#起動と進行の記録) への書き込みを許可する。
前提の道具は乗り換えの作業ブランチで展開する。

## 手順 0: 前提の確認

`normal` を受けて `node <skills>/d2-common/scripts/prereq.js .` を回す (読むだけ。JSON 1 行)。

| 結果の `next` | すること |
|---|---|
| `ok` (exit 0) | 手順 1 へ進む。`skills` の `review-refute-loop` が `found: null` の場合のレビュー方法は [routing.md](routing.md)「別系統のレビューを回せないとき」に従う |
| `install-skills` | 止まって報告する。`skills` のうち `required: true` で `found: null` のもの (`human-html-review`・`mid-harness`) を挙げ、入れ方を示す: toolbox プラグイン (`claude plugin install toolbox@suwa-sh-claude-plugins`) か、`~/.agents/skills/` への平置き。入れた後に同じ引数で起動し直す |
| `mid-harness-init` | リポに中ハーネスを展開してから、もう一度 `prereq.js` を回す (下の「中ハーネスの展開」)。`harness.missing` は足りないファイル、`harness.untracked` は在るが commit していないファイル (前の起動が展開の途中で切れた。下の手順を 1 からやり直す: 展開のスクリプトは在るファイルを飛ばすので、続きから進む) |

### 中ハーネスの展開

distillery2 は、リポに mid-harness の構成があることを前提にする (`AGENTS.md`・`docs/README.md`・エージェントの記憶 `.agents/memory/`・構成の正本 `.agents/harness.yaml`)。
無ければ、進行役が最初に 1 回だけ展開する (担当に任せない。git を使うため)。

`<mh>` は、`prereq.js` の結果の `skills` のうち `mid-harness` の `trusted` (利用者の側の場所にあるスキルのフォルダ) である。`trusted` が `null` (スキルがリポの中にしか無い) なら、展開せずに止まって人に返す (リポの中に置かれたスクリプトを、確認なしで実行しない)。python3 (3.11 以上) と PyYAML が要る (無ければ、入れ方を示して止まる)。
headless の起動では、`python3` の実行の許可が要る (許可が無くて止まったら、起動する側の許可に足してもらう)。

1. 今の branch が main であることを確かめる (違えば止まって報告する)。追跡しているファイルの変更は、下の「中ハーネスのパス」の下だけならよい (前の起動が、展開や stage の途中で切れたもの。続きから進める)。ほかのパスに変更があれば、止まって報告する
2. 棚卸し: `python3 <mh>/scripts/inventory.py . --out .distillery/logs/mid-harness/inventory.json` (置き場はリポの中の git 管理外。リポの外の一時フォルダに書かない)。
   結果に、既にあるエージェント向けの資産 (中ハーネスが作ったもの以外の `.claude/skills`・`.claude/agents`・手書きの `AGENTS.md` など) が載っていたら、展開せずに止まって人に返す: 「このリポには既存の資産がある。`mid-harness` スキルの `apply` で配置を決めてから、同じ引数で起動し直す」 (配置の承認は人の判断で、進行役が代わりに決めない。前の起動が展開したもの = `.agents/harness.yaml` が在るときは、既存の資産に数えない)
3. 展開: `python3 <mh>/scripts/scaffold.py . --targets claude-code,codex` → `python3 <mh>/scripts/gen_adapters.py .` → `python3 <mh>/scripts/check_drift.py .` (3 つとも exit 0。在るファイルは上書きされず、飛ばされる)。
   製品の CLI を起動する受け入れテスト (`verify.sh`) は、ここでは回さない (起動の中から別のエージェントを起動しない。人が `mid-harness` スキルの `audit` で回す。完了報告に書く)
4. `docs/README.md` に distillery2 の管理ブロックが既にあるリポ (途中から中ハーネスを入れるリポ) では、`node <skills>/d2-common/scripts/genDocsReadme.js` を回す (ひな形が足した文書を、入口の文書に載せる。回さないと、commit の hook の鮮度の検査が落ちる)
5. commit に入れるのは、中ハーネスのパスだけである (`git add -A` は使わない。利用者が置いた未追跡のファイルを巻き込まない):
   `git add -- AGENTS.md CLAUDE.md .agents .claude .codex scripts/agent-hooks docs/README.md docs/adr/README.md docs/architecture/README.md docs/rules/README.md docs/troubleshooting/README.md` (中ハーネスのパス。在るものだけを名指しする)。
   名指しした後に、`git status --porcelain --ignored -- AGENTS.md CLAUDE.md .agents .claude .codex scripts/agent-hooks docs` に `!!` (無視) の行が出たら、止まって人に返す (このリポの `.gitignore` が、製品別の設定か記憶の置き場を無視している。commit に入らないと、ほかの人の clone や headless の環境に届かない。無視の決まりを直すか、対象の製品を外すかは、人が決める)。
   `git commit -m "chore: mid-harness" -m "<attribution 行>"` で、main に commit する (要求の段の commit と同じく、main の上で直接。`delivery: pr` の実行設定が既にあるリポでは、pr-delivery.md「main の上で作る commit」の branch で作る)
6. もう一度 `prereq.js` を回し、exit 0 を確かめる (0 でなければ、`harness` を添えて止まって報告する)
7. 完了報告に、`python3 <mh>/scripts/trust_status.py .` の出力 (製品ごとに、利用者の側で要る trust の設定) をそのまま載せる (exit 3 でも止めない。利用者の設定は変えない)

展開した後の決まり:

- `docs/README.md` は、mid-harness のひな形の上に、`genDocsReadme.js` が管理ブロックを足す (ひな形の表と、人が書いた部分は触らない)
- 生成された製品別の設定 (`.claude/`・`.codex/` など) と `.agents/` は、整形と lint の対象から外す (`<skills>/d2-common/references/generated-files.md`)
- 担当を派遣するときは、記憶の入口 `.agents/memory/index.md` を「読むもの」に入れる (subagent-template.md)

## 手順 2: モデルの解決

`.distillery/config.yaml` があれば読み、`models.implementer` と `models.verifier` を解決する。

- `implementer: null` はセッション既定モデルなので、**実際のモデル名に解決してから** verifier と並べて記録する
- `verifier` は `opus` などの短い別名で書く (フル ID は `model` パラメータとして無効)

**独立検証の条件は「別のサブエージェント (文脈が新しい) で、実装役と同等以上のモデル」**。
同じモデル ID に解決されても止めない (記録だけ残す)。
止めるのは verifier が実装役より明らかに弱い別名 (例: 実装役が opus で verifier が haiku) のときだけ。

## 手順 3: UC の解決

④ なら UC を解決する。

- 引数が slug なら `use-cases.yaml` と照合する
- UC 名なら NFC 正規化して一意に一致する行を探す (複数なら候補を示して選ばせる)

## 手順 4: 旧形式の run と、上流で止めた UC

④ の再開時に確かめる。

- `runState.js status` が `legacy_order: true` (0.1.25 までの順の run) なら、main-merge.md の「旧形式の run」に従う
- 上流で止めた UC は再開しない (自動選択が `resume` を返したときだけ写し直して続ける)

## 手順 5: 作業ツリーの clean 判定

④・上流の差分の開始時に行う。
④ の再開時は branch 一致を確認する (feature)。

判定は `node <skills>/d2-common/scripts/implPaths.js dirty --cwd .` で行う (JSON 1 行。`clean` が `true` なら clean)。
手順書の「clean」「作業ツリーに何も無い」は、どれもこの判定を指す (`git status` の出力が空であることではない)。

| 欄 | 中身 | 扱い |
|---|---|---|
| `targets` | **追跡済みの変更**と、**未追跡でも `docs/` `packages/` `contracts/` `features/` `.distillery/` とティアのフォルダ (`implPaths.js list` が出すフォルダ) の配下のファイル** (git 管理外の作業の置き場 `.distillery/logs/` と `.distillery/worktrees/` は除く) | 1 つでもあれば clean でない。勝手に stash / commit せず整理を依頼して停止する |
| `ignored` | それ以外の未追跡ファイル (ハーネスの `run-stage.sh` などの実行スクリプト。ルート直下でも、上のフォルダ以外の下でも) | clean 判定に含めず、**報告に一覧として載せて無視**する (ハーネスのファイルで clean 条件を満たせなくなるため) |

`.git/info/exclude` への書き込みは前提にしない (権限で拒否されうる)。

### 再開のときの例外

④ の再開では、対象の変更がすべて `runState.js status` の `next_stage` の派遣の書き込み範囲 (派遣表) の中なら、止まった段の成果物なので整理を依頼せず、その段の受理の検査からやり直す (範囲の外が 1 つでもあれば止まる。引き継ぎファイル `<run>/handoff/**` は範囲の外でも数えない)。

例外として、`next_stage` が `contract` で契約の段が未完了、入力の commit が確定済みで、範囲外の変更が [基盤のスクリプト一覧](../../d2-foundation/references/scripts.md#スクリプトと生成物) にある `genConfig.js` と `genCheck.js` の再生成の出力だけなら、整理を依頼せず [契約の再生成](stage-uc.md#契約の再生成) から再開する。
この例外では、範囲外の変更を数える前に、同じ機能の `<run>/reviews/contract/<n>/` にある正規のレビュー記録 ([ファイル名の決まり](run-state.md#確認ページの回答待ちで残る記録)) のうち未追跡の通常ファイルだけを除く。`pending_page` がなくても適用し、ほかの段や機能のレビューと追跡済みの変更は数える。

④ の再開で `pending_page` があるときは、`implPaths.js dirty --cwd . --resume-pending` で判定する。同じ feature の run にある正規の未追跡記録だけを判定から外す ([run-state.md「確認ページの回答待ちで残る記録」](run-state.md#確認ページの回答待ちで残る記録))。run の追跡済みファイルに変更があれば、引き継ぎファイルも含めて止まり、整理を依頼する。run の外の段の成果物には上の派遣の書き込み範囲の判定を適用し、通ったら routing.md「確認ページの置き場と、止まった後の再開」に従う。
