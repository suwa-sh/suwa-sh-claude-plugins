# 起動シーケンスの細目

d2-run の本体 (SKILL.md) の「起動シーケンス」の手順 0 と 2〜5 の細目である。

## 手順 0: 前提の確認

起動のたびに、ほかの何よりも先に `node <skills>/d2-common/scripts/prereq.js .` を回す (読むだけ。JSON 1 行)。

| 結果の `next` | すること |
|---|---|
| `ok` (exit 0) | 手順 1 へ進む。`skills` の `review-refute-loop` が `found: null` でも止めない (別系統のモデルのレビューが回せず、同じモデルで代わりにレビューする。完了報告に書く) |
| `install-skills` | 止まって報告する。`skills` のうち `required: true` で `found: null` のもの (`human-html-review`・`mid-harness`) を挙げ、入れ方を示す: toolbox プラグイン (`claude plugin install toolbox@suwa-sh-claude-plugins`) か、`~/.agents/skills/` への平置き。入れた後に同じ引数で起動し直す |
| `mid-harness-init` | リポに中ハーネスを展開してから、もう一度 `prereq.js` を回す (下の「中ハーネスの展開」)。`harness.missing` は、足りないファイルである |

### 中ハーネスの展開

distillery2 は、リポに mid-harness の構成があることを前提にする (`AGENTS.md`・`docs/README.md`・エージェントの記憶 `.agents/memory/`・構成の正本 `.agents/harness.yaml`)。
無ければ、進行役が最初に 1 回だけ展開する (担当に任せない。git を使うため)。

1. 作業ツリーが clean で、今の branch が main であることを確かめる (違えば止まって報告する)
2. `mid-harness` スキルを `init <リポのルート>` で実行する。スキルの手順のとおりに、ひな形の展開・製品別の設定の生成・検査を回す。
   検査 (`verify.sh`) は、環境変数 `MID_HARNESS_VERIFY_SKIP_LLM=1` を付けて回す (ほかのエージェントを起動する検査を省く。起動の中から別のエージェントを起動しない)。
   既に一部の資産があるリポでは、mid-harness が `apply` に切り替えて配置案の確認ページを出す。そのときは、その確認を人に返して止まる (承認の後に、同じ引数で起動し直す)
3. もう一度 `prereq.js` を回し、exit 0 を確かめる (0 でなければ、`harness.missing` を添えて止まって報告する)
4. `git add -A` → `git commit -m "chore: mid-harness" -m "<attribution 行>"` で、main に commit する (要求の段の commit と同じく、main の上で直接。`delivery: pr` の実行設定が既にあるリポでは、pr-delivery.md「main の上で作る commit」の branch で作る)
5. 完了報告に、mid-harness が出した「ユーザーがやること」(製品ごとの trust の設定) をそのまま載せる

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
