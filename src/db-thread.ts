/** The thread behind db.ts. It has the connection, and the forum waits for its answers. */
import { workerData, type MessagePort } from "node:worker_threads";
import { connect, type Driver, type Param, type Result } from "./db-driver.ts";
import { translate, type Prepared } from "./dialect.ts";
import { hold, runScript } from "./tables.ts";

export type Call = { n: number; /** Milliseconds, 0 = as long as it takes. */ limit: number } & ({ do: "query"; sql: string; params: Param[] } | { do: "exec"; sql: string } | { do: "save"; note: string; dir: string } | { do: "begin" | "commit" | "rollback" | "open" | "hold" | "close" });
export type Reply = { n: number; result?: Result; kind?: string; error?: { message: string; code: string; unique: boolean; late: boolean; sql?: string } };

const { url, port, signal } = workerData as { url: string; port: MessagePort; signal: Int32Array };
let driver: Driver | undefined, transaction = false, broken = false, held = false;
/** What the connection was told last, see limitTo. */
let limited = 0;
/** Goes up when nobody waits for the present work any more. What is left of it must not touch the next connection. */
let turn = 0;
const known = new Map<string, Prepared>();
/** Tables where the database gives the numbers. PostgreSQL only tells them if asked. */
let counted: Set<string> | undefined;

async function open(): Promise<Driver> {
  if (driver) return driver;
  const mine = turn, d = await connect(url);
  d.onLost(() => { if (driver === d) { driver = undefined; broken = transaction; } });
  if (held) await hold(d);
  if (mine !== turn) { d.cut(); throw new Error("The database didn't answer in time."); }
  limited = 0;
  return driver = d;
}
async function withId(d: Driver, p: Prepared): Promise<string> {
  if (d.dialect.kind !== "postgres" || !p.into || /\bRETURNING\b/.test(p.sql)) return p.sql;
  counted ??= new Set((await d.query("SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'id' AND is_identity = 'YES'")).rows.map((r) => r.table_name));
  return counted.has(p.into) ? `${p.sql} RETURNING "id"` : p.sql;
}
async function limitTo(ms: number) {
  const d = await open();
  if (limited !== ms) { await d.limit(ms); limited = ms; }
}
async function query(sql: string, params: Param[], limit: number): Promise<Result> {
  if (broken) throw new Error("The connection to the database was lost in the middle of a change.");
  await limitTo(limit);
  const d = await open();
  let p = known.get(sql);
  if (!p) {
    p = translate(sql, d.dialect);
    p.sql = await withId(d, p);
    if (known.size < 5000) known.set(sql, p);
  }
  const mine = turn, values = p.order ? p.order.map((i) => params[i]) : params;
  const once = async () => {
    const r = await (await open()).query(p.sql, values, true);
    return p.into && r.rows.length && /RETURNING "id"$/.test(p.sql) ? { rows: [], changes: r.changes, id: r.rows.at(-1)!.id } : r;
  };
  try { return await once(); } catch (e) {
    // Servers close connections that were idle for long. Reading again does no harm
    if (mine !== turn || driver || transaction || !/^\s*SELECT\b/.test(sql)) throw e;
    await limitTo(limit);
    return once();
  }
}
async function work(m: Call): Promise<Result | void> {
  if (m.do === "query") return query(m.sql, m.params, m.limit);
  if (m.do === "open") { await open(); return; }
  if (m.do === "hold") { const d = await open(); held = true; return hold(d); }
  if (m.do === "save") { const { save } = await import("./backup-files.ts"); return { rows: [{ path: await save(m.note, m.dir, url) }], changes: 0, id: 0 }; }
  if (m.do === "close") { const d = driver; driver = undefined; await d?.close(); return; }
  if (m.do === "begin") { await (await open()).query("BEGIN"); transaction = true; return; }
  if (m.do === "commit" || m.do === "rollback") {
    const was = broken;
    transaction = broken = false;
    if (was) { if (m.do === "commit") throw new Error("The connection to the database was lost. Nothing was saved."); return; }
    await driver?.query(m.do === "commit" ? "COMMIT" : "ROLLBACK");
    limited = -1; // PostgreSQL takes back what was set in a transaction that failed
    return;
  }
  if (m.do === "exec") { await limitTo(0); await runScript(await open(), m.sql); counted = undefined; known.clear(); }
}
/** The database stops what takes too long. If even that answer doesn't come, the connection is dead without anybody having said so: a new one is needed. */
const MARGIN = 2000;
function answered(m: Call): Promise<Result | void> {
  if (!m.limit) return work(m);
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => {
    turn++; broken = transaction;
    const d = driver; driver = undefined;
    no(new Error("The database didn't answer in time."));
    d?.cut();
  }, m.limit + MARGIN); });
  return Promise.race([work(m), late]).finally(() => clearTimeout(timer));
}
const UNIQUE = new Set(["23505", "ER_DUP_ENTRY"]);
/** Stopped by limitTo: PostgreSQL, MySQL and MariaDB. mysql2 has no name for the last one. */
const LATE = new Set<unknown>(["57014", 3024, 1969]);

// One after the other, in the order they were asked
let last: Promise<void> = Promise.resolve();
port.on("message", (m: Call) => {
  last = last.then(async () => {
    const reply: Reply = { n: m.n };
    try { reply.result = await answered(m) ?? undefined; reply.kind = driver?.dialect.kind; } catch (e) {
      const x = e as Error & { code?: string; errno?: number };
      reply.error = { message: x.message || String((x as { errors?: unknown[] }).errors?.[0] ?? x.code ?? "The database doesn't answer."), code: String(x.code ?? ""), unique: UNIQUE.has(String(x.code)), late: LATE.has(x.code) || LATE.has(x.errno), ...("sql" in m ? { sql: m.sql } : {}) };
    }
    port.postMessage(reply);
    Atomics.add(signal, 0, 1); Atomics.notify(signal, 0);
  });
});
