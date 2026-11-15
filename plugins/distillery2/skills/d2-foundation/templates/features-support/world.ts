/**
 * world.ts — Cucumber の World (d2-foundation テンプレート)
 *
 * タグ @browser が付いたシナリオはブラウザドライバ、それ以外は api ドライバを選ぶ。
 * ドライバは step 定義から `this.driver` で使う。
 * 現在時刻は `this.setNow('2026-11-05T12:00:00+09:00')` で決める (固定の時計。アプリには createTestApp({ clock }) で渡る)。
 * 前提のデータは `this.db` (シナリオごとの pglite。migration 済み) に step から入れる。usecase を経由しない。
 *
 * 参照 (Context7 /cucumber/cucumber-js v13.2.1): setWorldConstructor(CustomWorld); World を継承。
 */
// @d2:if command
// コマンドを起動するドライバは step 定義から `this.command` で使う (`await this.command.run([...], { tier: '<ティア>' })`)。
// @d2:end
// @d2:if db:postgres-temp
// このプロダクトのテスト用の DB は一時の PostgreSQL。`this.db.psql('<SQL>')` で前提のデータを入れ、接続先は `this.db.env` (PGHOST など)。
// @d2:end
import { World, setWorldConstructor } from '@cucumber/cucumber';
// @d2:if db:pglite
import { FixedClock, type PgHarness } from '@repo/test-support';
// @d2:end
// @d2:if !db:pglite
import { FixedClock } from '@repo/test-support';
// @d2:end
// @d2:if http|browser
import type { Driver } from './drivers/types';
// @d2:end
// @d2:if http
import { ApiDriver } from './drivers/api';
// @d2:end
// @d2:if http|browser
import { BrowserDriver } from './drivers/browser';
// @d2:end
// @d2:if command
import { CommandDriver } from './drivers/command.cjs';
// @d2:end
// @d2:if db:postgres-temp
import type { TempDatabase } from './db/postgres-temp.cjs';
// @d2:end

export class D2World extends World {
  // @d2:if http|browser
  driver!: Driver;
  // @d2:end
  // @d2:if command
  /** コマンドを起動するドライバ (hooks.ts の Before が selectDriver で用意する) */
  command!: CommandDriver;
  /** このシナリオの実行の記録の置き場 (絶対パス。hooks.ts の Before が入れる) */
  traceFile = '';
  // @d2:end
  scenarioId = '';
  /** 固定の時計。既定はシナリオを始めた時刻で止まる */
  clock = new FixedClock();
  // @d2:if db:pglite
  /** シナリオごとの DB (hooks.ts の Before が用意する。RDB が無いプロダクトでは undefined) */
  harness?: PgHarness;

  /** 前提のデータを入れる DB (migration 済み)。RDB が無いプロダクトで呼ぶと失敗する */
  get db() {
    if (!this.harness)
      throw new Error('このプロダクトには DB のハーネスが無い (migration のディレクトリが無い)');
    return this.harness.pg;
  }
  // @d2:end
  // @d2:if db:postgres-temp
  /** シナリオごとの DB (hooks.ts の Before が用意する。移行ファイルのフォルダが無いプロダクトでは undefined) */
  database?: TempDatabase;

  /** 前提のデータを入れる DB (移行ファイルを流し済み)。DB が無いプロダクトで呼ぶと失敗する */
  get db(): TempDatabase {
    if (!this.database)
      throw new Error('このプロダクトにはテスト用の DB が無い (移行ファイルのフォルダが無い)');
    return this.database;
  }
  // @d2:end

  /** 現在時刻を決める (タイムゾーン付きの ISO 8601) */
  setNow(at: string): void {
    this.clock.set(at);
  }

  /** タグからドライバを選ぶ。hooks.ts の Before から、DB を用意した後に呼ぶ。 */
  // @d2:if http|browser
  selectDriver(tags: readonly string[]): void {
  // @d2:end
  // @d2:if !http&!browser
  selectDriver(_tags: readonly string[]): void {
  // @d2:end
    // @d2:if http&db:pglite
    this.driver = tags.includes('@browser')
      ? new BrowserDriver()
      : new ApiDriver({ db: this.harness?.pg, clock: this.clock });
    // @d2:end
    // @d2:if http&!db:pglite
    this.driver = tags.includes('@browser')
      ? new BrowserDriver()
      : new ApiDriver({ clock: this.clock });
    // @d2:end
    // @d2:if browser&!http
    if (tags.includes('@browser')) this.driver = new BrowserDriver();
    // @d2:end
    // @d2:if command
    this.command = new CommandDriver();
    this.command.scenario = { id: this.scenarioId, traceFile: this.traceFile };
    // @d2:end
    // @d2:if command&db:postgres-temp
    if (this.database) this.command.setEnv(this.database.env);
    // @d2:end
  }
  // @d2:if http

  /** api ドライバ (非 @browser) を取り出す。画面ロジックに `this.api.asFetch(placement)` を渡すときに使う。 */
  get api(): ApiDriver {
    if (!(this.driver instanceof ApiDriver))
      throw new Error('この step は api ドライバ (非 @browser) でのみ実行できます');
    return this.driver;
  }
  // @d2:end
}

setWorldConstructor(D2World);
