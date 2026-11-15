'use strict';
/**
 * postgres-temp.cjs — 一時の PostgreSQL のテストハーネス (d2-foundation テンプレート)
 *
 * - テストの実行ごとに、`initdb` と `pg_ctl` で一時インスタンスを 1 つ起こす (一時フォルダ。docker は使わない)。
 *   待ち受けは UNIX ソケットだけにする (TCP のポートを使わないので、ほかのインスタンスとぶつからない)。
 * - 移行ファイルは `<DB の移行ファイルを持つティアのフォルダ>/migrations/*.sql` を名前の昇順で、ひな形の DB に 1 回だけ流す。
 *   ティアのフォルダは `.distillery/config.yaml` の tiers[].dir、ティアは D2_DATASTORE_OWNER か datastore_owner から引く。
 * - シナリオごとに、ひな形から新しい DB を作る (createDatabase)。移行ファイルの初期データは残り、前のシナリオの書込は残らない。
 * - 接続先は環境変数 PGHOST / PGPORT / PGDATABASE / PGUSER で渡す (database.env)。psql などの libpq の道具はそのまま読む。
 * - 終わったら stop で止めて、一時フォルダごと消す。プロセスが途中で終わっても止める。
 *
 * `initdb` / `pg_ctl` / `psql` が PATH に無い環境では、起こすときに誤りにする (黙って飛ばさない)。
 * step の言語 (TypeScript / JavaScript) のどちらからも読めるように CommonJS で書く。外部の依存は無い。
 *
 * 参照 (PostgreSQL 14 の文書と手元の 14.23 で確かめた): initdb -D/-U/-A/-E/--no-locale/--no-sync、
 *   pg_ctl -D/-l/-o/-w/-m start|stop、postgres -h/-k/-p/-F、psql -X/-q/-A/-t/-v ON_ERROR_STOP=1/-d/-c/-f、
 *   CREATE DATABASE ... TEMPLATE。
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/runtime.cjs');

const TOOLS = ['initdb', 'pg_ctl', 'psql'];
const USER = 'd2';
const PORT = '5432'; // ソケットのファイル名に使うだけ (TCP では待ち受けない)
const TEMPLATE_DB = 'd2_template';
/** UNIX ソケットのパスの長さの上限 (macOS は 104 バイト)。一時フォルダが深いときは /tmp に置く */
const SOCKET_DIR_MAX = 80;

/** 道具を動かす (シェルを通さず、引数は配列で渡す)。落ちたら、標準エラーを付けて誤りにする */
function runTool(tool, args, env) {
  const r = spawnSync(tool, args, { encoding: 'utf8', env: { ...process.env, ...env } });
  if (r.error && r.error.code === 'ENOENT')
    throw new Error(
      `postgres-temp: ${tool} が見つからない。PostgreSQL の ${TOOLS.join(' / ')} を入れて PATH を通す (テスト用の DB の起こし方が postgres-temp のとき、シナリオはこれらを使う)`,
    );
  if (r.error) throw new Error(`postgres-temp: ${tool} を起動できない (${r.error.message})`);
  if (r.status !== 0)
    throw new Error(
      `postgres-temp: ${tool} ${args.join(' ')} が落ちた (exit ${r.status})\n${r.stderr || r.stdout}`,
    );
  return r.stdout;
}

function loadMigrations(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => path.join(dir, f));
}

/** シナリオごとの DB */
class TempDatabase {
  constructor(server, name) {
    this.server = server;
    this.name = name;
    /** 接続先 (PGHOST / PGPORT / PGDATABASE / PGUSER) */
    this.env = { ...server.env, PGDATABASE: name };
  }

  /** SQL を流して、結果を返す (列は `|` 区切り、行は改行区切り。前提のデータを入れる・結果を確かめるのに使う) */
  psql(sql) {
    return runTool(
      'psql',
      ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql],
      this.env,
    ).replace(/\n$/, '');
  }

  async drop() {
    runTool(
      'psql',
      [
        '-X',
        '-q',
        '-v',
        'ON_ERROR_STOP=1',
        '-d',
        'postgres',
        '-c',
        `DROP DATABASE IF EXISTS "${this.name}" WITH (FORCE)`,
      ],
      this.server.env,
    );
  }
}

class PostgresTemp {
  constructor(opts = {}) {
    this.migrationsDir = opts.migrationsDir || runtime.migrationsDir(opts.repoRoot);
    this.baseDir = null;
    this.env = null;
    this.count = 0;
    this.onExit = () => this.stopSync();
  }

  /** 移行ファイルのフォルダがあるか (DB を持たないプロダクトでは無い) */
  static hasMigrations(opts = {}) {
    const dir = opts.migrationsDir || runtime.migrationsDir(opts.repoRoot);
    return Boolean(dir && fs.existsSync(dir));
  }

  /** 一時インスタンスを起こして、移行ファイルをひな形の DB に流す (実行ごとに 1 回。終わったら stop する) */
  static async start(opts = {}) {
    const server = new PostgresTemp(opts);
    server.startSync();
    return server;
  }

  startSync() {
    for (const tool of TOOLS) runTool(tool, ['--version']);
    let base = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-pg-'));
    if (base.length > SOCKET_DIR_MAX) {
      fs.rmSync(base, { recursive: true, force: true });
      base = fs.mkdtempSync('/tmp/d2-pg-');
    }
    this.baseDir = base;
    this.env = { PGHOST: base, PGPORT: PORT, PGUSER: USER };
    process.once('exit', this.onExit);
    const data = path.join(base, 'data');
    runTool('initdb', [
      '-D',
      data,
      '-U',
      USER,
      '-A',
      'trust',
      '-E',
      'UTF8',
      '--no-locale',
      '--no-sync',
    ]);
    // -h '' は TCP で待ち受けない、-k はソケットの置き場、-F は fsync なし (テスト用の使い捨てなので速さを優先)
    runTool('pg_ctl', [
      '-D',
      data,
      '-l',
      path.join(base, 'postgres.log'),
      '-w',
      '-o',
      `-h '' -k '${base}' -p ${PORT} -F`,
      'start',
    ]);
    runTool(
      'psql',
      [
        '-X',
        '-q',
        '-v',
        'ON_ERROR_STOP=1',
        '-d',
        'postgres',
        '-c',
        `CREATE DATABASE "${TEMPLATE_DB}"`,
      ],
      this.env,
    );
    for (const file of loadMigrations(this.migrationsDir))
      runTool(
        'psql',
        ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', TEMPLATE_DB, '-f', file],
        this.env,
      );
  }

  /** シナリオごとの新しい DB (ひな形の写し)。終わったら drop する */
  async createDatabase() {
    this.count += 1;
    const name = `d2_s${this.count}`;
    runTool(
      'psql',
      [
        '-X',
        '-q',
        '-v',
        'ON_ERROR_STOP=1',
        '-d',
        'postgres',
        '-c',
        `CREATE DATABASE "${name}" TEMPLATE "${TEMPLATE_DB}"`,
      ],
      this.env,
    );
    return new TempDatabase(this, name);
  }

  stopSync() {
    if (!this.baseDir) return;
    const base = this.baseDir;
    this.baseDir = null;
    process.removeListener('exit', this.onExit);
    // 止められなくても一時フォルダは消す (起こす途中で落ちたときなど)
    spawnSync('pg_ctl', ['-D', path.join(base, 'data'), '-m', 'immediate', '-w', 'stop'], {
      encoding: 'utf8',
    });
    fs.rmSync(base, { recursive: true, force: true });
  }

  /** インスタンスを止めて、一時フォルダごと消す */
  async stop() {
    this.stopSync();
  }
}

module.exports = { PostgresTemp, TempDatabase };
