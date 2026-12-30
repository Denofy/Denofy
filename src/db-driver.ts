/** Talks to PostgreSQL, MySQL and MariaDB. Used by the thread behind db.ts, and by backups, which have a connection of their own. */
import type { Dialect, Kind } from "./dialect.ts";

export type Param = string | number | bigint | boolean | null | Uint8Array;
export interface Result { rows: Record<string, any>[]; changes: number; id: number }
export interface Driver {
  dialect: Dialect;
  /** The SQL has to be in the language of this database already. `keep` = will be used again. */
  query(sql: string, params?: Param[], keep?: boolean): Promise<Result>;
  /** Many rows, some at a time. In PostgreSQL only within a transaction. */
  each(sql: string): AsyncIterable<Record<string, any>[]>;
  /** No statement may take longer. 0 = no limit. */
  limit(ms: number): Promise<unknown>;
  close(): Promise<void>;
  /** Ends the connection at once, without asking the other side, which may be gone. */
  cut(): void;
  /** Told once when the connection is gone. */
  onLost(fn: () => void): void;
}

export function kindOf(url: string): Kind {
  const p = /^([a-z]+):\/\//.exec(url)?.[1];
  if (p === "postgres" || p === "postgresql") return "postgres";
  if (p === "mysql" || p === "mariadb") return "mysql";
  throw new Error("DATABASE_URL must start with postgres://, mysql:// or mariadb://.");
}
/** For messages: never with the password. */
export function place(url: string): string {
  try { const u = new URL(url); return `${u.protocol}//${u.host}${u.pathname}`; } catch { return "the address in DATABASE_URL"; }
}

/** PostgreSQL can't store this character, and nobody can see it. */
const clean = (v: Param): Param => typeof v === "string" && v.includes("\0") ? v.replaceAll("\0", "") : v;

export async function connect(url: string): Promise<Driver> {
  return kindOf(url) === "postgres" ? postgres(url) : mysql(url);
}

async function postgres(url: string): Promise<Driver> {
  // @ts-ignore It brings no types of its own
  const { default: pg } = await import("pg");
  // Everything the forum counts fits into the numbers of JavaScript. Yes and no are 1 and 0, as in MySQL.
  const NUMBERS = new Set([20, 21, 23, 26, 700, 701, 1700]), number = (s: string) => Number(s), text = (s: string) => s, bool = (s: string) => s === "t" ? 1 : 0;
  const types = { getTypeParser: (oid: number, format?: string): any => format === "binary" || oid === 17 ? pg.types.getTypeParser(oid, format as "text") : NUMBERS.has(oid) ? number : oid === 16 ? bool : text };
  const client = new pg.Client({ connectionString: url, types, application_name: "denofy", keepAlive: true, connectionTimeoutMillis: 10_000 });
  let lost: (() => void) | undefined;
  client.on("error", () => lost?.());
  client.on("end", () => lost?.());
  await client.connect();
  const names = new Map<string, string>();
  return {
    dialect: { kind: "postgres", maria: false, loose: "", exact: "" },
    async query(sql, params = [], keep = false) {
      let name = keep ? names.get(sql) : undefined;
      if (keep && !name && names.size < 2000) names.set(sql, name = `q${names.size}`);
      const r = await client.query({ text: sql, values: params.map((p) => { const v = clean(p); return v instanceof Uint8Array ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v; }), ...(name ? { name } : {}) });
      return { rows: r.rows ?? [], changes: r.rowCount ?? 0, id: 0 };
    },
    async *each(sql) {
      await client.query(`DECLARE many NO SCROLL CURSOR FOR ${sql}`);
      for (let rows: Record<string, any>[]; (rows = (await client.query("FETCH 500 FROM many")).rows).length;) yield rows;
      await client.query("CLOSE many");
    },
    limit: (ms) => client.query(`SET statement_timeout = ${ms}`),
    close: () => client.end(),
    cut: () => client.connection.stream.destroy(),
    onLost(fn) { lost = fn; },
  };
}

async function mysql(url: string): Promise<Driver> {
  const { createConnection } = await import("mysql2/promise");
  const u = new URL(url), ssl = u.searchParams.get("ssl") ?? u.searchParams.get("sslmode");
  // MySQL 8 encrypts the password with a key it sends first. Somebody between the two could send another one, but not on the same machine
  const near = u.searchParams.has("socket") || /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(u.hostname), trusting = near || ["1", "true"].includes(u.searchParams.get("allowPublicKeyRetrieval") ?? "");
  const conn = await createConnection({
    host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port) || 3306, ...(u.searchParams.has("socket") ? { socketPath: u.searchParams.get("socket")! } : {}), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: decodeURIComponent(u.pathname.slice(1)),
    allowPublicKeyRetrieval: trusting, charset: "utf8mb4", connectTimeout: 10_000, enableKeepAlive: true, decimalNumbers: true, supportBigNumbers: false, maxPreparedStatements: 2000,
    ...(ssl && !["0", "false", "disable"].includes(ssl) ? { ssl: { rejectUnauthorized: ssl !== "no-verify" } } : {}),
  }).catch((e) => {
    throw e.code !== "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED" ? e : new Error("MySQL wants an encrypted connection for the password. Add ?ssl=1 to DATABASE_URL. If only you can use the network between the forum and the database, for example one of Docker, ?allowPublicKeyRetrieval=true works as well.");
  });
  let lost: (() => void) | undefined;
  conn.on("error", () => lost?.());
  (conn as unknown as { connection: { on(e: string, fn: () => void): void } }).connection.on("end", () => lost?.());
  const version = String(((await conn.query("SELECT VERSION() v"))[0] as { v: string }[])[0].v), maria = /mariadb/i.test(version), [major, minor] = version.replace(/^5\.5\.5-/, "").split(".").map(Number);
  if (maria ? major < 10 || (major === 10 && minor < 6) : major < 8) { await conn.end(); throw new Error(`Denofy needs MySQL 8.0 or MariaDB 10.6 at least. This is ${version}.`); }
  const exact = maria ? "utf8mb4_nopad_bin" : "utf8mb4_0900_bin", loose = maria ? "utf8mb4_general_ci" : "utf8mb4_0900_as_ci";
  // Quotes, || and backslashes as in the standard, so that the same SQL means the same everywhere. Values too long are errors.
  await conn.query("SET SESSION sql_mode = 'ANSI_QUOTES,PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES,STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,ERROR_FOR_DIVISION_BY_ZERO'");
  await conn.query(`SET NAMES utf8mb4 COLLATE ${exact}`);
  await conn.query("SET SESSION transaction_isolation = 'READ-COMMITTED'").catch(() => conn.query("SET SESSION tx_isolation = 'READ-COMMITTED'"));
  await conn.query("SET SESSION innodb_ft_enable_stopword = OFF");
  await conn.query("SET SESSION group_concat_max_len = 1000000");
  return {
    dialect: { kind: "mysql", maria, loose, exact },
    async query(sql, params = [], keep = false) {
      // Whole numbers go as such: MySQL takes no others for LIMIT
      const values = params.map((p) => { const v = clean(p); return typeof v === "number" && Number.isSafeInteger(v) ? BigInt(v) : v instanceof Uint8Array ? Buffer.from(v.buffer, v.byteOffset, v.byteLength) : v; });
      // Never `query` with values: its way of escaping relies on backslashes
      const [r] = keep || values.length ? await conn.execute(sql, values as never) : await conn.query(sql);
      return Array.isArray(r) ? { rows: r as Record<string, any>[], changes: 0, id: 0 } : { rows: [], changes: r.affectedRows, id: r.insertId };
    },
    async *each(sql) {
      const rows = (conn as unknown as { connection: { query(sql: string): { stream(o: object): AsyncIterable<Record<string, any>> } } }).connection.query(sql).stream({ highWaterMark: 500 });
      let some: Record<string, any>[] = [];
      for await (const r of rows) if (some.push(r) >= 500) { yield some; some = []; }
      if (some.length) yield some;
    },
    // MySQL only stops reading, MariaDB counts in seconds
    limit: (ms) => conn.query(maria ? `SET SESSION max_statement_time = ${ms / 1000}` : `SET SESSION max_execution_time = ${ms}`),
    close: () => conn.end(),
    cut: () => conn.destroy(),
    onLost(fn) { lost = fn; },
  };
}
