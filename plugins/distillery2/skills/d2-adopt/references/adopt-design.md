# 旧版の画面部品と一覧の取り込み

## 入力

旧版の `design/latest/design-event.yaml` の `screens`、同じ場所の `storybook-app/`、distillery2 の機能一覧、要求と ADR。旧版では画面名と機能名が日本語で、`story` が Storybook の表示名になっている。ソースの既定 export の title と named export、機能一覧を照合する。

## 手順と完了

1. 旧版 Storybook の通常ファイルを相対配置ごと `docs/design/storybook-app/` に写す。依存のインストール結果や静的ビルドは写しに含めない。
2. `docs/design/screens.yaml` に通常の basis、tokens、画面の行を書く。`name` は一意の PascalCase、`route` は通常の経路、`original_name` と `original_route` は元の値。元の `uc` を機能一覧の `slug` と照合し `uc_slugs` に記録する。画面に機能が無い場合は空の配列。
3. `story` は表示タイトルから `src/` 相対のファイルに引き直す。画面状態は現物の named export、コンポーネントは実ファイルを使う。元の画面と Story の対応を確定できない場合は止め、進行役に報告する。
4. 通常の `validateScreens.js` と、Storybook と旧版の画面対応の照合に渡す。

書き込みは `docs/design/**`。取り込み先の UI パッケージは進行役の通常の取り込みで更新する。
