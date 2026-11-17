'use strict';
/**
 * hooks.js — Cucumber の Before / After (d2-foundation テンプレート。step の言語が JavaScript のとき)
 *
 * Before: scenario_id = `<uc_slug>#<シナリオ名>` を組み立て、
 // @d2:if db:postgres-temp
 *         シナリオごとの DB (一時の PostgreSQL。移行ファイルのフォルダがあるときだけ) を用意し、
 // @d2:end
 *         ドライバを用意する。
 * After: ドライバと DB を後片付けする。
 *
 * scenario_id の uc_slug は feature のタグ @uc:<slug> から取る。無ければ feature のファイル名を使う。
 */
// @d2:if db:postgres-temp
const { Before, After, AfterAll } = require('@cucumber/cucumber');
// @d2:end
// @d2:if !db:postgres-temp
const { Before, After } = require('@cucumber/cucumber');
// @d2:end
const runtime = require('./lib/runtime.cjs');
// @d2:if db:postgres-temp
const { PostgresTemp } = require('./db/postgres-temp.cjs');

/** テストの実行ごとに 1 つの一時インスタンス (最初に DB が要るシナリオで起こす) */
let postgres = null;
// @d2:end

Before(async function (hook) {
  const tags = hook.pickle.tags.map((t) => t.name);
  const slug = runtime.ucSlug(hook.pickle);
  this.scenarioId = `${slug}#${hook.pickle.name}`;
  // @d2:if db:postgres-temp
  if (PostgresTemp.hasMigrations()) {
    postgres = postgres ?? (await PostgresTemp.start());
    this.database = await postgres.createDatabase();
  }
  // @d2:end
  this.selectDriver(tags);
});

After(async function () {
  // @d2:if db:postgres-temp
  try {
    await this.teardownDriver();
  } finally {
    if (this.database) await this.database.drop();
  }
  // @d2:end
  // @d2:if !db:postgres-temp
  await this.teardownDriver();
  // @d2:end
});
// @d2:if db:postgres-temp

AfterAll(async () => {
  if (postgres) await postgres.stop();
  postgres = null;
});
// @d2:end
