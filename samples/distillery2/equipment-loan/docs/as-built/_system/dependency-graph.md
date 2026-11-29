# 依存グラフ (抽出)

## 実態 (dependency-cruiser)

コードの import から抽出した実際の依存。

```mermaid
graph LR
  n__storybook["@storybook"]
  n__tailwindcss["@tailwindcss"]
  n__vitejs["@vitejs"]
  n_apps_web["apps/web"]
  n_node_modules["node_modules"]
  n_packages_ui["packages/ui"]
  n_typescript_eslint["typescript-eslint"]
  n_apps_web --> n__tailwindcss
  n_apps_web --> n__vitejs
  n_apps_web --> n_node_modules
  n_apps_web --> n_packages_ui
  n_apps_web --> n_typescript_eslint
  n_packages_ui --> n__storybook
  n_packages_ui --> n_node_modules
```

## 違反

| from | to | rule | severity |
|---|---|---|---|
| apps/web/dist/assets/index-CffzjJvF.js | apps/web/dist/assets/index-CffzjJvF.js | no-orphans | warn |
