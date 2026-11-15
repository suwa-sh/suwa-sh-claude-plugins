/** postgres-temp.cjs の型 (d2-foundation テンプレート)。使い方は postgres-temp.cjs の先頭の説明を参照。 */
export interface PostgresTempOptions {
  /** 移行ファイルのフォルダ (既定は <DB の移行ファイルを持つティアのフォルダ>/migrations) */
  migrationsDir?: string;
  repoRoot?: string;
}

/** 接続先 (libpq の環境変数) */
export interface PgEnv {
  PGHOST: string;
  PGPORT: string;
  PGUSER: string;
  PGDATABASE: string;
}

/** シナリオごとの DB */
export class TempDatabase {
  readonly name: string;
  readonly env: PgEnv;
  /** SQL を流して、結果を返す (列は `|` 区切り、行は改行区切り) */
  psql(sql: string): string;
  drop(): Promise<void>;
}

export class PostgresTemp {
  static hasMigrations(options?: PostgresTempOptions): boolean;
  static start(options?: PostgresTempOptions): Promise<PostgresTemp>;
  createDatabase(): Promise<TempDatabase>;
  stop(): Promise<void>;
}
