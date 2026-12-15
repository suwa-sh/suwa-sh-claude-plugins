# worker ティアのルール

- **入力**: 自ティアが関与する契約 (AsyncAPI) とその切り出し、消費する RDB 契約の read model。
- イベント再配送を前提に、処理は冪等に書く。同一イベントの二重処理で結果が変わらないこと。
- publish するメッセージは AsyncAPI の message schema に従う。逸脱は契約の変更要求を経由する。
