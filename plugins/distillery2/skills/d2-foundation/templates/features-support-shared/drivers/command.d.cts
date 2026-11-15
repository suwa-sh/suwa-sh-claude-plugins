/** command.cjs の型 (d2-foundation テンプレート)。使い方は command.cjs の先頭の説明を参照。 */
export interface CommandResult {
  /** 終了コード (シグナルで終わったときは -1) */
  exit: number;
  stdout: string;
  stderr: string;
  signal: string | null;
}

export interface RunOptions {
  /** 標準入力に流す文字列か Buffer */
  stdin?: string | Buffer;
  /** 足す環境変数 (値を undefined にした変数は消す) */
  env?: Record<string, string | undefined>;
  /** 作業フォルダ (既定は sandbox。相対パスは sandbox から) */
  cwd?: string;
  /** コマンドのティア id (argv[0] の相対パスをティアのフォルダから引き、そのティアの計装を付ける) */
  tier?: string;
}

export class CommandDriver {
  constructor(options?: { repoRoot?: string });
  /** シナリオの文脈。hooks の Before が入れる */
  scenario: { id: string; traceFile: string } | null;
  /** 直前の run の結果 */
  last: CommandResult | null;
  /** シナリオごとの一時フォルダ (絶対パス)。初めて読んだときに作る */
  readonly sandbox: string;
  tierPath(tierId: string, ...rest: string[]): string;
  setEnv(env: Record<string, string>): void;
  run(argv: readonly string[], options?: RunOptions): Promise<CommandResult>;
  teardown(): Promise<void>;
}
