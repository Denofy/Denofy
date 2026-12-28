/** Puts a backup, or a forum from the time of SQLite, into the database. Must not import db.ts. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { isSqlite, open, save, type Head, type Part } from "./backup-files.ts";
import { connect, type Driver, type Param } from "./db-driver.ts";
import { migrations } from "./migrations.ts";
import { alone, ASIDE, columnsOf, lost, made, namesUpTo, ours, q, references, runScript, stepOf, TABLES, VERSION_TABLE, type Column } from "./tables.ts";
import { wordColumns, wordValues } from "./words.ts";

export interface Source { head: Pick<Head, "schema" | "steps">; parts: () => AsyncIterable<Part>; /** SQLite was less strict: what doesn't fit is left out. */ loose?: boolean; done?: () => void }
export interface Loaded { /** The backup of what was there before. */ kept: string; /** What was left out, and how many. */ left: Record<string, number> }

/** `fresh`: the backup was made a moment ago, and nothing has happened since. Then logins and waiting mail stay as well. `keep`: make a backup of what is there now. */
export async function restore(from: string, { fresh = false, keep = true } = {}): Promise<Loaded> {
  if (!config.databaseUrl) throw new Error("DATABASE_URL is missing.");
  if (!existsSync(from)) throw new Error(`${from} doesn't exist.`);
  const source: Source = isSqlite(from) ? (await import("./import/sqlite.ts")).openOld(from) : await open(from);
  try {
    // Once from front to back, before anything changes
    for await (const _ of source.parts());
    return await load(source, { fresh, keep });
  } finally { source.done?.(); }
}

/** Is there no forum in the database yet? */
export async function isEmpty(): Promise<boolean> {
  const d = await connect(config.databaseUrl);
  try { return !(await columnsOf(d)).has("schema_version") || !(await d.query("SELECT version FROM schema_version")).rows[0]?.version; } finally { await d.close(); }
}
export async function load(source: Source, { fresh = false, keep = true } = {}): Promise<Loaded> {
  const d = await connect(config.databaseUrl), pg = d.dialect.kind === "postgres", left: Record<string, number> = {};
  try {
    await alone(d);
    await d.query(TABLES[d.dialect.kind][0]);
    if (!pg) await putBack(d);
    const all = await columnsOf(d), failed = (e: unknown) => new Error(`The current database can't be saved first (${e instanceof Error ? e.message : e}). To replace it without a copy, add --without-copy.`);
    let old: string[];
    try { old = [...(await ours(d, all)).keys()]; } catch (e) {
      if (keep) throw failed(e);
      const names = new Set([...NEW, "schema_version", ...made(source.head.steps.map((s) => s.code))]);
      old = [...all.keys()].filter((t) => names.has(t));
    }
    if (!old.length) {
      const taken = [...all.keys()].filter((t) => ["users", "topics", "posts", "groups", "settings"].includes(t));
      if (taken.length) throw new Error(`This database belongs to something else: it has a table called ${taken[0]}. Create an empty one for the forum.`);
    }
    let kept = "";
    if (keep && old.length && (await d.query("SELECT version FROM schema_version")).rows[0]?.version) {
      try { kept = await save("before-restore", config.backupDir || join(config.dataDir, "backups")); }
      catch (e) { throw failed(e); }
    }
    if (pg) {
      // All in one: if anything goes wrong, nothing has happened
      await d.query("BEGIN");
      try {
        if (old.length) await d.query(`DROP TABLE ${old.map(q).join(", ")}`);
        await fill(d, source, fresh, left);
        await d.query("COMMIT");
      } catch (e) { await d.query("ROLLBACK").catch(() => {}); throw e; }
      await d.query("ANALYZE").catch(() => {});
    } else {
      await d.query("SET SESSION sql_mode = CONCAT(@@sql_mode, ',NO_AUTO_VALUE_ON_ZERO')");
      // Outside of the "try": if this fails, the old tables still have their names, and taking the new ones away would take them
      if (old.length) await d.query(`RENAME TABLE ${old.map((t) => `${q(t)} TO ${q(ASIDE + t)}`).join(", ")}`);
      try { await fill(d, source, fresh, left); }
      catch (e) { await putBack(d, [...(await ours(d)).keys()]); throw e; }
      await tidyUp(d);
    }
    return { kept, left };
  } finally { await d.close().catch(() => {}); }
}

/** MySQL: the old tables get their names back, after a restore that didn't get to its end. */
async function putBack(d: Driver, fresh: string[] = []) {
  const all = [...(await columnsOf(d)).keys()], aside = all.filter((t) => t.startsWith(ASIDE));
  await d.query("SET foreign_key_checks = 0");
  try {
    // Without this one, the new tables were complete, and only the old ones had to go
    if (aside.includes(`${ASIDE}schema_version`)) {
      const gone = [...new Set([...fresh, ...aside.map((t) => t.slice(ASIDE.length)), ...all.filter((t) => NEW.has(t))])].filter((t) => all.includes(t));
      if (gone.length) await d.query(`DROP TABLE ${gone.map(q).join(", ")}`);
      await d.query(`RENAME TABLE ${aside.map((t) => `${q(t)} TO ${q(t.slice(ASIDE.length))}`).join(", ")}`);
    } else if (aside.length) await d.query(`DROP TABLE ${aside.map(q).join(", ")}`);
    else if (fresh.length) await d.query(`DROP TABLE ${fresh.map(q).join(", ")}`);
  } finally { await d.query("SET foreign_key_checks = 1"); }
}
/** Tables that newer versions have, and the one before a restore perhaps not yet. */
const NEW = new Set(made(migrations.map((_, v) => stepOf(v, "mysql"))));
async function tidyUp(d: Driver) {
  const aside = [...(await columnsOf(d)).keys()].filter((t) => t.startsWith(ASIDE));
  if (!aside.length) return;
  await d.query("SET foreign_key_checks = 0");
  if (aside.includes(`${ASIDE}schema_version`)) await d.query(`DROP TABLE ${q(`${ASIDE}schema_version`)}`);
  const rest = aside.filter((t) => t !== `${ASIDE}schema_version`);
  if (rest.length) await d.query(`DROP TABLE ${rest.map(q).join(", ")}`);
  await d.query("SET foreign_key_checks = 1");
}

/** Builds the tables as they were at the time of the backup, fills them, and brings them up to date. */
async function fill(d: Driver, source: Source, fresh: boolean, left: Record<string, number>) {
  const { schema, steps } = source.head, kind = d.dialect.kind, pg = kind === "postgres";
  await runScript(d, `${VERSION_TABLE}; INSERT INTO schema_version (version) VALUES (0)`);
  for (let v = 0; v < schema; v++) await runScript(d, stepOf(v, kind));
  for (const s of steps) await runScript(d, s.code);
  const tables = await ours(d);
  const now = await columnsOf(d);
  for (const t of made(steps.map((s) => s.code))) if (now.has(t)) tables.set(t, now.get(t)!);

  // Tables point to each other in circles, so nothing is checked until everything is there
  const links = (await references(d)).filter((r) => tables.has(r.table)), again: string[] = [];
  if (pg) for (const r of links) {
    again.push(`ALTER TABLE ${q(r.table)} ADD CONSTRAINT ${q(r.name)} ${(await d.query("SELECT pg_get_constraintdef(oid) AS x FROM pg_constraint WHERE conname = $1 AND conrelid = CAST($2 AS REGCLASS)", [r.name, q(r.table)])).rows[0].x}`);
    await d.query(`ALTER TABLE ${q(r.table)} DROP CONSTRAINT ${q(r.name)}`);
  } else await d.query("SET foreign_key_checks = 0");
  // What new forums start with
  for (const t of tables.keys()) if (t !== "schema_version") await d.query(`DELETE FROM ${q(t)}`);

  if (!pg) await d.query("BEGIN");
  for await (const part of source.parts()) {
    const at = tables.get(part.table);
    if (!at) { left[part.table] = (left[part.table] ?? 0) + part.rows.length; continue; }
    await insert(d, part, at, source.loose ? left : undefined);
  }
  if (!pg) await d.query("COMMIT");

  // An answer without its topic goes, a topic without its label stays. What goes can leave others behind without a parent
  for (let found = !!source.loose; found;) {
    found = false;
    for (const r of links) {
      const { rows: [{ n }] } = await d.query(`SELECT COUNT(*) AS n FROM ${q(r.table)} x WHERE ${lost(r)}`);
      if (n) { left[r.table] = (left[r.table] ?? 0) + n; await withoutParent(d, r); found = true; }
    }
  }
  // The words for the search point to their posts without a link
  if (source.loose && tables.has("post_search")) await d.query("DELETE FROM post_search WHERE NOT EXISTS (SELECT 1 FROM posts p WHERE p.id = post_search.post_id)");
  if (!pg) {
    await d.query("SET foreign_key_checks = 1");
    if (!source.loose) for (const r of links) if ((await d.query(`SELECT COUNT(*) AS n FROM ${q(r.table)} x WHERE ${lost(r)}`)).rows[0].n) throw new Error(`Rows of ${r.table} point to something that doesn't exist.`);
  }
  for (const sql of again) await d.query(sql);
  if (pg) for (const [t, list] of tables) for (const c of list) if (c.counted) await d.query(`SELECT setval(pg_get_serial_sequence($1, $2), (SELECT COALESCE(MAX(${q(c.name)}), 0) + 1 FROM ${q(t)}), false)`, [q(t), c.name]);

  // Everybody has to log in again, and mail that was waiting back then is not sent
  if (!fresh) for (const t of ["sessions", "login_challenges", "password_resets", "email_tokens", "mail_queue"]) if (tables.has(t)) await d.query(`DELETE FROM ${t}`);
  // Since the backup, more people have got them than it knows. An administrator decides about the rest
  await d.query("UPDATE mailings SET state = 'stopped' WHERE state = 'sending'");
  for (let v = schema; v < migrations.length; v++) await runScript(d, stepOf(v, kind));
  await d.query(`UPDATE schema_version SET version = ${migrations.length}, made = '${namesUpTo(migrations.length, kind)}'`);
}
async function withoutParent(d: Driver, r: Awaited<ReturnType<typeof references>>[number]) {
  const pg = d.dialect.kind === "postgres", other = `(SELECT ${q(r.target)} FROM (SELECT ${q(r.target)} FROM ${q(r.parent)}) y)`, where = `${q(r.column)} IS NOT NULL AND ${q(r.column)} NOT IN ${other}`;
  const optional = (await d.query(`SELECT is_nullable AS x FROM information_schema.columns WHERE table_schema = ${pg ? "current_schema()" : "DATABASE()"} AND table_name = '${r.table}' AND column_name = '${r.column}'`)).rows[0].x === "YES";
  await d.query(optional && !r.cascade ? `UPDATE ${q(r.table)} SET ${q(r.column)} = NULL WHERE ${where}` : `DELETE FROM ${q(r.table)} WHERE ${where}`);
}

const MOST_VALUES = 20_000, MOST_BYTES = 4_000_000;
async function insert(d: Driver, part: Part, at: Column[], left?: Record<string, number>) {
  const kind = d.dialect.kind, own = part.table === "post_search" ? wordColumns(kind) : [], columns = [...part.columns, ...own];
  const types = part.columns.map((c) => at.find((x) => x.name === c)), title = part.columns.indexOf("title"), body = part.columns.indexOf("body");
  const unknown = part.columns.find((_, i) => !types[i]);
  if (unknown) throw new Error(`${part.table} has no column called ${unknown}.`);
  let rows = part.rows;
  if (left) {
    rows = rows.map((r) => r.map((v, i) => loosely(v, types[i]!))).filter((r) => r.every((v, i) => typeof v !== "string" || v.length <= types[i]!.max));
    if (rows.length < part.rows.length) left[part.table] = (left[part.table] ?? 0) + part.rows.length - rows.length;
  }
  let values: Param[] = [], n = 0, bytes = 0;
  const flush = async () => {
    if (!n) return;
    const list = Array.from({ length: n }, (_, r) => `(${columns.map((_, c) => kind === "postgres" ? `$${r * columns.length + c + 1}` : "?").join(", ")})`).join(", ");
    await d.query(`INSERT INTO ${q(part.table)} (${columns.map(q).join(", ")}) VALUES ${list}`, values);
    values = []; n = bytes = 0;
  };
  for (const r of rows) {
    const row = own.length ? [...r, ...wordValues(kind, String(r[title]), String(r[body]))] : r;
    const size = row.reduce<number>((sum, v) => sum + (typeof v === "string" || v instanceof Uint8Array ? v.length : 8), 0);
    if (n && (values.length + row.length > MOST_VALUES || bytes + size > MOST_BYTES)) await flush();
    values.push(...row); n++; bytes += size;
  }
  await flush();
}
/** SQLite takes any value anywhere. */
function loosely(v: Param, c: Column): Param {
  if (v === null || v instanceof Uint8Array) return v;
  if (/^(bigint|int)/.test(c.type)) { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; }
  if (/char|text/.test(c.type)) return String(v);
  return v;
}
