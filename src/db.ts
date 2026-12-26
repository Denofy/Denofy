/**
 * The database: PostgreSQL, MySQL or MariaDB, see dialect.ts for the SQL.
 * The connection lives in a thread of its own, and every call waits for its answer. So a change is never interrupted
 * by another request, and permissions are plain questions with plain answers. The way to the thread takes about 0.03 ms.
 */
import { existsSync } from "node:fs";
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads";
import { config } from "./config.ts";
import { place, type Param, type Result } from "./db-driver.ts";
import type { Call, Reply } from "./db-thread.ts";
import type { Kind } from "./dialect.ts";
import { migrations } from "./migrations.ts";
import { ASIDE, namesUpTo, stepOf, TABLES, VERSION_TABLE } from "./tables.ts";

export type Row = Record<string, any>;
export class DbError extends Error {
  readonly code: string;
  /** There is already a row like this. */
  readonly unique: boolean;
  readonly sql?: string;
  constructor(e: NonNullable<Reply["error"]>) { super(e.message); this.name = "DbError"; this.code = e.code; this.unique = e.unique; this.sql = e.sql; }
}

if (!config.databaseUrl) throw new Error("DATABASE_URL is missing. It says where the database is, for example postgres://denofy:password@localhost/denofy, see docs/INSTALL.md.");
/** For commands that run without a database, such as creating an extension: every table is empty. */
const none = config.databaseUrl === "none:";
const signal = new Int32Array(new SharedArrayBuffer(4)), { port1, port2 } = new MessageChannel();
const thread = none ? undefined : new Worker(new URL("./db-thread.ts", import.meta.url), { workerData: { url: config.databaseUrl, port: port2, signal }, transferList: [port2] });
thread?.unref(); port1.unref();
let calls = 0, kind: Kind | undefined = none ? "postgres" : undefined, depth = 0, closed = false;
/** Nothing in the forum may take longer. Changes of the tables may. */
let patience = 60_000;

type Ask<T> = T extends { n: number } ? Omit<T, "n"> : never;
function ask(call: Ask<Call>, most = patience): Result | undefined {
  if (closed) throw new Error("The database is closed.");
  if (none) return { rows: [], changes: 0, id: 0 };
  const n = ++calls, until = Date.now() + most;
  port1.postMessage({ ...call, n });
  for (;;) {
    const seen = Atomics.load(signal, 0), got = receiveMessageOnPort(port1)?.message as Reply | undefined;
    if (got) {
      if (got.n !== n) continue; // an answer nobody waits for anymore
      if (got.error) throw new DbError(got.error);
      kind = got.kind as Kind ?? kind;
      return got.result;
    }
    if (Atomics.wait(signal, 0, seen, Math.max(1, Math.min(until - Date.now(), 2 ** 31 - 1))) === "timed-out" && Date.now() >= until) throw new Error("The database didn't answer in time.");
  }
}
const query = (sql: string, params: Param[]) => ask({ do: "query", sql, params })!;

export const db = {
  all: (sql: string, ...params: Param[]): Row[] => query(sql, params).rows,
  get: (sql: string, ...params: Param[]): Row | undefined => query(sql, params).rows[0],
  /** First column of the first row, for COUNT and the like. */
  value: (sql: string, ...params: Param[]): any => Object.values(query(sql, params).rows[0] ?? {})[0],
  run: (sql: string, ...params: Param[]) => { const { id, changes } = query(sql, params); return { id, changes }; },
  /** Adds a row, or replaces the one with the same key. */
  put(table: string, key: string[], row: Record<string, Param>) {
    const names = Object.keys(row);
    return db.run(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")}) ON CONFLICT (${key.join(", ")}) DO UPDATE SET ${names.filter((n) => !key.includes(n)).map((n) => `${n} = excluded.${n}`).join(", ")}`, ...Object.values(row));
  },
  /** For work that takes its time, such as counting everything again. */
  slowly<T>(fn: () => T): T { const before = patience; patience = Infinity; try { return fn(); } finally { patience = before; } },
  /** Several statements at once, for creating tables. */
  exec: (sql: string) => { ask({ do: "exec", sql }, Infinity); },
  /** All or nothing. `fn` must be synchronous. */
  tx<T>(fn: () => T): T {
    if (depth) return fn();
    ask({ do: "begin" });
    depth++;
    try {
      const result = fn();
      depth--;
      ask({ do: "commit" });
      return result;
    } catch (e) {
      if (depth) { depth--; try { ask({ do: "rollback" }); } catch { /* the first error says more */ } }
      throw e;
    }
  },
  /** Tells others that the forum runs with this database, so that nobody restores a backup meanwhile. */
  hold() { ask({ do: "hold" }); },
  get kind(): Kind { return kind!; },
  close() { if (closed) return; try { ask({ do: "close" }); } finally { closed = true; port1.close(); void thread?.terminate(); } },
};

function migrate() {
  try { ask({ do: "open" }); } catch (e) { throw new Error(`No connection to ${place(config.databaseUrl)}: ${(e as Error).message}`); }
  // Only one process at a time changes the tables
  const lock = TABLES[db.kind];
  db.all(lock[0]);
  try {
    db.exec(VERSION_TABLE);
    const current: number = db.value("SELECT version FROM schema_version") ?? 0;
    if (current > migrations.length) throw new Error("This database was used with a newer version of Denofy. Update Denofy, or restore an older backup.");
    if (!current) {
      if (db.value(`SELECT COUNT(*) FROM information_schema.tables WHERE table_name = '${ASIDE}schema_version' AND table_schema = ${db.kind === "postgres" ? "current_schema()" : "DATABASE()"}`)) throw new Error("Restoring a backup was interrupted. Start it again: npm run restore");
      if (existsSync(config.oldDb)) throw new Error(`There is a forum in ${config.oldDb}, which first has to move to the database server. Start the forum once, that does it. For a new forum, give this file another name.`);
      db.run("INSERT OR IGNORE INTO schema_version (version) VALUES (0)");
    } else if (current < migrations.length && config.backupDir) {
      console.log(`Updating the database. A copy of the old one is in ${ask({ do: "save", note: `before-update-${current}`, dir: config.backupDir }, Infinity)!.rows[0].path}`);
    }
    for (let v = current; v < migrations.length; v++) {
      // MySQL can't take back changes of tables. If one fails, its number stays, and the message says where.
      db.tx(() => { db.run("UPDATE schema_version SET made = ?", namesUpTo(v + 1, db.kind)); db.exec(stepOf(v, db.kind)); db.run("UPDATE schema_version SET version = ?", v + 1); });
    }
  } finally { db.all(lock[1]); }
}
if (!none) migrate();
