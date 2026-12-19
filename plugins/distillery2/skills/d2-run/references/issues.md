# 課題ファイル

前のステップへ戻す課題を、git 管理のファイルで持つ。

- 置き場所: `docs/feedback/<issue>.md`。front matter は `kind` (互換)・`target_step` (戻し先: requirements / decide / foundation / scenario / contract / implementation)・`title`・`from_uc` (slug)・`status: open`・`created`。本文は課題の本文
- 振り分けは [routing.md](routing.md)「前のステップの課題」。上流 (要求・決定・基盤) は上流の差分、main マージ済みの UC への課題は開き直し (`reopen_targets`)
- `kind: plugin` (プラグインへ持ち帰る課題): 自動選択のきっかけにしない。distillery2 を直した後に人が消す (commit 済みのファイルは、そのファイルを追跡している branch で `git rm` して commit。まだ commit していないファイルは `rm`)。完了報告に一覧を載せる (`scan` の `plugin`)。`workaround: true` の課題 (リポの中で回避して続けた) では止まらない。止まるのは `scan` の `plugin_blocking` が残るときだけで、そのとき自動選択は `plugin-blocked` を返し、新しい機能を始めない。後から回避した課題は `feedbackBatch.js workaround` で回避済みに変える (routing.md「プラグインの不具合」)
- UC の課題は main マージのときに `feedbackBatch.js file-issues` が課題ファイルにする (squash の 1 commit に入る)。上流で止めるときは routing.md「上流で止めるとき」の手順で一時の worktree から main へ入れる。課題の `resume_from` (scenario / contract / implementation) は写し直した後に続ける段
- 記憶に置いた指摘 (`.agents/memory/upstream-notes/` のファイル。古い形は `docs/feedback/` の `postponed: true`): 前の段への課題のうち、直さなくても今の段の作業を終えられるもの (担当が blocking: false と書いた課題、上流の直しのレビューで出た差分に関わらない指摘)。課題の置き場には入れない。自動選択のきっかけにしない (`scan` の `postponed`)。予定の機能をすべて作り終えた後に、まとめて直す (戻し先の段ごとの上流の差分) (`feedbackBatch.js take-postponed` が課題の置き場へ移す)。人が途中で直すと頼んだとき (`notes=fix`) は、次の機能の入口で、点検の課題と一緒に直す。機能がもう無いときに人が「載せて終える」と決めたものは `postponed: kept` (`feedbackBatch.js keep-postponed`)。routing.md「記憶に置く指摘」
- 一覧 `docs/feedback/README.md` は genDocsReadme が生成する (`docs/README.md` には件数と種類ごとの内訳と一覧へのリンクだけ)
- 消すのは反映したとき (routing.md「課題の消し方」)。中身は git の履歴に残る
