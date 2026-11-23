# ② 決定

非機能グレード表と ADR を作り、確認して commit する。

1. sub `d2-decide` を派遣する。受理の検査 (1 コマンドずつ。どれかが落ちたら、出力を添えて担当に差し戻す): `node <skills>/d2-decide/scripts/validateAdr.js docs/adr` が exit 0、`node <skills>/d2-decide/scripts/validateNfrGrade.js docs/nfr/nfr-grade.yaml` が exit 0、write-set の外が変わっていない
2. 引き継ぎファイルを処理し、決定のレビュー (`--point decide`) を回してから、`docs/adr/_review-summary.md` を材料に確認ページ (非機能グレード表の要点、各決定と却下した案、confidence: low の決定は選択肢として提示。担当の報告の「手元と違う版を決めた道具」があれば、道具ごとに手元の版・決めた版・理由を載せる (手元のゲートは手元の版で回るので、決めた版で動くことは CI でしか確かめられない)。モードの規則で人に返す問いがあるときだけ止まり、無ければ推奨で承認して記録。置き場と、止まるときの控えは routing.md「確認ページの置き場と、止まった後の再開」。次の起動は、担当を派遣し直さずに 3 から続ける)
3. 承認されたら `node <skills>/d2-common/scripts/genDocsReadme.js` で `docs/README.md` を更新し、`git add -A -- docs .agents/memory .distillery ':(exclude).distillery/logs'` → `git commit -m "decide: nfr and adr" -m "<attribution 行>"`。選択が変わった決定は ADR を直して (sub に戻す) 再提示

決定の差分 (実装で見つかったルールの穴を直す) の手順は、routing.md「上流の差分」にある。
