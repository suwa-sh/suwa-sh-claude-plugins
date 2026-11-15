'use strict';
/**
 * hooks.js — Cucumber の Before / After (d2-foundation テンプレート。step の言語が JavaScript のとき)
 *
 * Before: scenario_id = `<uc_slug>#<シナリオ名>` を組み立て、この実行で初めて書くトレースのファイルを作り直し、
 // @d2:if db:postgres-temp
 *         シナリオごとの DB (一時の PostgreSQL。移行ファイルのフォルダがあるときだけ) を用意し、
 // @d2:end
 *         ドライバを用意する。D2_TRACE_DIR が未設定なら `.distillery/runs/<slug>/traces/`。
 * After: ドライバと DB を後片付けする。
 *
 * scenario_id の uc_slug は feature のタグ @uc:<slug> から取る。無ければ feature のファイル名を使う。
 * 実行の記録 (トレース) は、起動するコマンドの外付けの計装が書く (ドライバが記録用の環境変数を渡す)。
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
  this.traceFile = runtime.traceFileFor(this.scenarioId, slug);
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
