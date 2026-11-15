'use strict';
/**
 * world.js — Cucumber の World (d2-foundation テンプレート。step の言語が JavaScript のとき)
 *
 * step 定義は CommonJS の JavaScript で書く (変換なしで読む)。World は step 定義から `this` で使う。
 // @d2:if command
 * - `this.command`: コマンドを起動するドライバ。`await this.command.run([...], { tier: '<ティア>' })` が { exit, stdout, stderr } を返す。
 *   作業フォルダはシナリオごとの一時フォルダ (`this.command.sandbox`) で、シナリオの後に消える。
 // @d2:end
 // @d2:if db:postgres-temp
 * - `this.db`: シナリオごとの DB (一時の PostgreSQL。移行ファイルを流し済み)。`this.db.psql('<SQL>')` で前提のデータを入れる。
 *   前提のデータを、対象のコマンドを経由して作らない (その機能の振る舞いと前提が混ざる)。
 // @d2:end
 *
 * 参照 (cucumber-js 13.3.0 で確かめた): setWorldConstructor(World を継承したクラス)。
 */
const { World, setWorldConstructor } = require('@cucumber/cucumber');
// @d2:if command
const { CommandDriver } = require('./drivers/command.cjs');
// @d2:end

class D2World extends World {
  constructor(options) {
    super(options);
    /** `<uc_slug>#<シナリオ名>` (hooks.js の Before が入れる) */
    this.scenarioId = '';
    /** このシナリオの実行の記録の置き場 (絶対パス。hooks.js の Before が入れる) */
    this.traceFile = '';
    // @d2:if command
    /** コマンドを起動するドライバ (hooks.js の Before が selectDriver で用意する) */
    this.command = null;
    // @d2:end
    // @d2:if db:postgres-temp
    /** シナリオごとの DB (hooks.js の Before が用意する。移行ファイルのフォルダが無いプロダクトでは null) */
    this.database = null;
    // @d2:end
  }
  // @d2:if db:postgres-temp

  /** 前提のデータを入れる DB (移行ファイルを流し済み)。DB が無いプロダクトで呼ぶと失敗する */
  get db() {
    if (!this.database)
      throw new Error('このプロダクトにはテスト用の DB が無い (移行ファイルのフォルダが無い)');
    return this.database;
  }
  // @d2:end

  /** ドライバを用意する。hooks.js の Before から、DB を用意した後に呼ぶ。 */
  selectDriver(_tags) {
    // @d2:if command
    this.command = new CommandDriver();
    this.command.scenario = { id: this.scenarioId, traceFile: this.traceFile };
    // @d2:end
    // @d2:if command&db:postgres-temp
    if (this.database) this.command.setEnv(this.database.env);
    // @d2:end
  }

  /** ドライバを後片付けする。hooks.js の After が呼ぶ。 */
  async teardownDriver() {
    // @d2:if command
    if (this.command) await this.command.teardown();
    // @d2:end
  }
}

setWorldConstructor(D2World);

module.exports = { D2World };
