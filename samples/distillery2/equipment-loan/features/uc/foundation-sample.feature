@uc:foundation-sample
Feature: 基盤の見本
  基盤の土台 (テスト用の DB・API・画面) を、シナリオから動かせることを確かめる見本。
  機能のシナリオではない。機能を足した後も成り立つことだけを確かめる。

  Scenario: テスト用の DB に、契約の表が空で用意される
    Then DB の表 "employees" の行は 0 件である
    And DB の表 "equipment" の行は 0 件である
    And DB の表 "reservations" の行は 0 件である

  Scenario: DB に直接入れた前提のデータを読み出せる
    Given DB の表 "employees" に行を入れる:
      | name  |
      | 社員A |
    Then DB の表 "employees" の行は 1 件である

  @acceptance
  Scenario: API が、要求に付けた追跡の ID を応答のヘッダで返す
    When API に追跡の ID "foundation-sample-1" を付けて GET "/api/" を呼ぶ
    Then 応答のヘッダ "X-Request-Id" は "foundation-sample-1" である

  @acceptance @browser
  Scenario: 画面を開くと、システムの名前が表示される
    When 画面 "/" を開く
    Then 画面に "備品貸出予約システム" と表示される
