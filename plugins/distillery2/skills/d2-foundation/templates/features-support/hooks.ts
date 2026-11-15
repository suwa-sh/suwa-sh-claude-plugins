/**
 * hooks.ts — Cucumber の Before / After (d2-foundation テンプレート)
 *
 * Before: scenario_id = `<uc_slug>#<scenario name>` を組み立て、この実行で初めて書くトレースファイルを作り直し、
 *         シナリオごとの DB (migration 済みの pglite。migration のディレクトリがあるときだけ) を用意し、
 *         ドライバを選び、トレース文脈を張る。D2_TRACE_DIR が未設定なら `.distillery/runs/<slug>/traces/`。
 * After: ドライバと DB を後片付けする。
 *
 * scenario_id の uc_slug は feature のタグ @uc:<slug> から取る。無ければ feature ファイル名を使う。
 */
// @d2:if db:postgres-temp
// このプロダクトのテスト用の DB は一時の PostgreSQL (db/postgres-temp.cjs)。実行ごとに 1 つ起こし、シナリオごとに新しい DB を作る。
// @d2:end
// @d2:if db:postgres-temp
import { Before, After, AfterAll, type ITestCaseHookParameter } from '@cucumber/cucumber';
// @d2:end
// @d2:if !db:postgres-temp
import { Before, After, type ITestCaseHookParameter } from '@cucumber/cucumber';
// @d2:end
// @d2:if command
import { mkdirSync, rmSync } from 'node:fs';
// @d2:end
// @d2:if !command
import { rmSync } from 'node:fs';
// @d2:end
import * as path from 'node:path';
// @d2:if db:pglite
import { PgHarness } from '@repo/test-support/pglite-harness';
// @d2:end
import { enterScenario, exitScenario, sanitizeScenarioId } from '@repo/test-support/tracer';
// @d2:if db:postgres-temp
import { PostgresTemp } from './db/postgres-temp.cjs';
// @d2:end
import type { D2World } from './world';

function ucSlug(pickle: ITestCaseHookParameter['pickle']): string {
  const tag = pickle.tags.map((t) => t.name).find((n) => n.startsWith('@uc:'));
  if (tag) return tag.slice('@uc:'.length);
  const uri = pickle.uri || 'unknown.feature';
  return (uri.split('/').pop() ?? uri).replace(/\.feature$/, '');
}

/** この実行で初めて書くトレースファイル。前回の実行分に追記すると図に経路が二重に載るため、初回だけ作り直す */
const resetTraceFiles = new Set<string>();
// @d2:if db:postgres-temp

/** テストの実行ごとに 1 つの一時インスタンス (最初に DB が要るシナリオで起こす) */
let postgres: PostgresTemp | null = null;
// @d2:end

Before(async function (this: D2World, hook: ITestCaseHookParameter) {
  const tags = hook.pickle.tags.map((t) => t.name);
  const slug = ucSlug(hook.pickle);
  this.scenarioId = `${slug}#${hook.pickle.name}`;
  if (!process.env.D2_TRACE_DIR)
    process.env.D2_TRACE_DIR = path.join('.distillery', 'runs', slug, 'traces');
  const traceFile = path.join(
    process.env.D2_TRACE_DIR,
    `${sanitizeScenarioId(this.scenarioId)}.jsonl`,
  );
  if (!resetTraceFiles.has(traceFile)) {
    rmSync(traceFile, { force: true });
    resetTraceFiles.add(traceFile);
  }
  // @d2:if command
  // 起動するコマンドの計装は追記するだけなので、置き場を先に作る。コマンドの作業フォルダは sandbox なので絶対パスで渡す
  mkdirSync(path.resolve(process.env.D2_TRACE_DIR), { recursive: true });
  this.traceFile = path.resolve(traceFile);
  // @d2:end
  // @d2:if db:pglite
  if (PgHarness.hasMigrations()) this.harness = await PgHarness.fresh();
  // @d2:end
  // @d2:if db:postgres-temp
  if (PostgresTemp.hasMigrations()) {
    postgres = postgres ?? (await PostgresTemp.start());
    this.database = await postgres.createDatabase();
  }
  // @d2:end
  this.selectDriver(tags);
  enterScenario(this.scenarioId); // 以降の step 実行まで文脈が伝播する
});

After(async function (this: D2World) {
  // @d2:if db:none&http|db:none&browser
  if (this.driver) await this.driver.teardown();
  // @d2:end
  // @d2:if db:none&command
  if (this.command) await this.command.teardown();
  // @d2:end
  // @d2:if !db:none
  try {
    // @d2:if http|browser
    if (this.driver) await this.driver.teardown();
    // @d2:end
    // @d2:if command
    if (this.command) await this.command.teardown();
    // @d2:end
  } finally {
    // @d2:if db:pglite
    if (this.harness) await this.harness.stop();
    // @d2:end
    // @d2:if db:postgres-temp
    if (this.database) await this.database.drop();
    // @d2:end
  }
  // @d2:end
  exitScenario();
});
// @d2:if db:postgres-temp

AfterAll(async () => {
  if (postgres) await postgres.stop();
  postgres = null;
});
// @d2:end
