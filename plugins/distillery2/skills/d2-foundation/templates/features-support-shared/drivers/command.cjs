'use strict';
/**
 * command.cjs — コマンドを起動するドライバ (d2-foundation テンプレート)
 *
 * シナリオの step から、対象のコマンドを子プロセスで起動し、終了コードと出力を見る。
 *   const r = await this.command.run(['bin/relay-gate', 'check'], { tier: 'facade', stdin: '...' });
 *   // r = { exit, stdout, stderr, signal }
 *
 * - 作業フォルダは、シナリオごとの一時フォルダ (sandbox)。初めて使うときに作り、teardown で消す。
 * - `tier` を渡すと、argv[0] の相対パスをそのティアのフォルダ (`.distillery/config.yaml` の tiers[].dir) から引く
 *   (そこにファイルが無ければ、PATH のコマンドとして扱う)。
 *   渡さないときは argv をそのまま使い、argv の中でティアのフォルダの下を指す最初の絶対パスからティアを決める
 *   (`this.command.tierPath('<ティア>', '<相対パス>')` で絶対パスにできる)。
 * - 環境変数は、いまのプロセスのもの → 記録用 (lib/runtime.cjs の traceEnv) → setEnv で足したもの → run の env の順に重ねる。
 *   記録用の環境変数は、シナリオの文脈 (hooks の Before が scenario に入れる) があるときだけ付く。
 *
 * step の言語 (TypeScript / JavaScript) のどちらからも読めるように CommonJS で書く。外部の依存は無い。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/runtime.cjs');

class CommandDriver {
  constructor({ repoRoot = process.cwd() } = {}) {
    this.repoRoot = repoRoot;
    this.tiers = runtime.readConfig(repoRoot).tiers;
    this.traceProfiles = runtime.loadTraceProfiles(repoRoot);
    /** シナリオの文脈 { id, traceFile }。hooks の Before が入れる */
    this.scenario = null;
    /** 直前の run の結果 */
    this.last = null;
    this.extraEnv = {};
    this.sandboxDir = null;
    this.children = new Set();
  }

  /** シナリオごとの一時フォルダ (絶対パス)。初めて呼んだときに作る */
  get sandbox() {
    if (!this.sandboxDir) this.sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-sandbox-'));
    return this.sandboxDir;
  }

  /** ティアのフォルダからのパスを絶対パスにする (例: tierPath('facade', 'bin/relay-gate')) */
  tierPath(tierId, ...rest) {
    return path.join(
      runtime.tierDir(tierId, { repoRoot: this.repoRoot, tiers: this.tiers }),
      ...rest,
    );
  }

  /** このシナリオで起動するコマンドすべてに足す環境変数 (例: テスト用の DB の接続先) */
  setEnv(env) {
    Object.assign(this.extraEnv, env);
  }

  /** argv からティアを決める: tier の指定 → argv の中でティアのフォルダの下を指す最初のパス */
  resolveTier(argv, tierId) {
    const opts = { repoRoot: this.repoRoot, tiers: this.tiers };
    if (tierId) {
      runtime.tierDir(tierId, opts); // 設定に無いティアは誤り
      return this.tiers.find((t) => t.id === tierId);
    }
    for (const a of argv) {
      if (!path.isAbsolute(a)) continue;
      const hit = runtime.tierOfPath(a, opts);
      if (hit) return hit;
    }
    return null;
  }

  /**
   * コマンドを起動して、終わるまで待つ。
   * @param argv  [コマンド, 引数...]
   * @param options.stdin  標準入力に流す文字列か Buffer
   * @param options.env    足す環境変数 (値を undefined にした変数は消す)
   * @param options.cwd    作業フォルダ (既定は sandbox。相対パスは sandbox から)
   * @param options.tier   コマンドのティア id (argv[0] の相対パスをティアのフォルダから引き、そのティアの計装を付ける)
   */
  run(argv, options = {}) {
    if (!Array.isArray(argv) || !argv.length)
      throw new Error('run: argv は [コマンド, 引数...] の配列');
    const tier = this.resolveTier(argv, options.tier);
    const args = argv.map(String);
    if (options.tier && !path.isAbsolute(args[0])) {
      // ティアのフォルダにあるファイルならそれを起動する。無ければ PATH のコマンド (bash など) として扱う
      const inTier = this.tierPath(options.tier, args[0]);
      if (fs.existsSync(inTier)) args[0] = inTier;
    }
    const cwd = path.resolve(this.sandbox, options.cwd || '.');
    const env = {
      ...process.env,
      // 計装が子プロセスへ親の span を渡す変数。土台の環境に残っていると、起動するコマンドの根の親になってしまうので外す
      D2_TRACE_PARENT: undefined,
      ...runtime.traceEnv({
        repoRoot: this.repoRoot,
        tiers: this.tiers,
        profiles: this.traceProfiles,
        scenario: this.scenario,
        tier,
      }),
      ...this.extraEnv,
      ...(options.env || {}),
    };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    return new Promise((resolve, reject) => {
      const child = spawn(args[0], args.slice(1), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
      this.children.add(child);
      const out = [];
      const err = [];
      child.stdout.on('data', (d) => out.push(d));
      child.stderr.on('data', (d) => err.push(d));
      child.on('error', (e) => {
        this.children.delete(child);
        reject(new Error(`コマンドを起動できない: ${args[0]} (${e.message})`));
      });
      child.on('close', (code, signal) => {
        this.children.delete(child);
        this.last = {
          exit: code === null ? -1 : code,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
          signal: signal || null,
        };
        resolve(this.last);
      });
      // 標準入力を読まずに終わるコマンドでも落ちないようにする (EPIPE)
      child.stdin.on('error', () => {});
      child.stdin.end(options.stdin === undefined ? '' : options.stdin);
    });
  }

  /** 残っている子プロセスを止め、sandbox を消す */
  async teardown() {
    for (const child of this.children) child.kill('SIGKILL');
    this.children.clear();
    if (this.sandboxDir) fs.rmSync(this.sandboxDir, { recursive: true, force: true });
    this.sandboxDir = null;
  }
}

module.exports = { CommandDriver };
