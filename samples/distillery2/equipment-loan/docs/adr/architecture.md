---
basis: requirements@1922bda77cbaa5d5a6c1c8018ee66abd81184cd2 contracts@f55f9fb7380112214ea434fba9543dfc8f82065c
---

# アーキテクチャ (決めたもの)

accepted な ADR とティア構成・契約・RDRA から決定論的に描いた構成図 (C4 モデルのレベル 1 / 2)。実装の実態は `docs/as-built/_system/dependency-graph.md` を見る。

## システムコンテキスト図

```mermaid
graph LR
  actor_1(["社員"]):::actor
  sys["備品貸出予約システム"]:::system
  ext_1["部署チャット通知"]:::external
  actor_1 -->|利用する| sys
  sys ---|連携する| ext_1
  classDef actor fill:#2563EB,color:#fff,stroke:none
  classDef system fill:#1E3A8A,color:#fff,stroke:none
  classDef tier fill:#3B82F6,color:#fff,stroke:none
  classDef store fill:#0EA5E9,color:#fff,stroke:none
  classDef external fill:#6B7280,color:#fff,stroke:none
```

## コンテナ図

```mermaid
graph LR
  subgraph sys["備品貸出予約システム"]
    api["api<br/>backend / go<br/>データストア所有 (migration)"]:::tier
    web["web<br/>frontend / typescript"]:::tier
    datastore[("データストア<br/>RDB 等")]:::store
  end
  ext_1["部署チャット通知"]:::external
  web -->|"api-http (openapi)"| api
  api -->|所有・migration| datastore
  classDef actor fill:#2563EB,color:#fff,stroke:none
  classDef system fill:#1E3A8A,color:#fff,stroke:none
  classDef tier fill:#3B82F6,color:#fff,stroke:none
  classDef store fill:#0EA5E9,color:#fff,stroke:none
  classDef external fill:#6B7280,color:#fff,stroke:none
```
