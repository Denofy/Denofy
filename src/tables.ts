/** What is in the database: tables, columns, and what points where. For db.ts, backups and restoring. Must not import db.ts. */
import type { Driver } from "./db-driver.ts";
import { define, statements, translate, type Kind } from "./dialect.ts";
import { migrations } from "./migrations.ts";

export interface Column { name: string; type: string; /** Longest text. */ max: number; counted: boolean }
export interface Reference { name: string; table: string; column: string; parent: string; target: string; cascade: boolean }

/** MySQL can't take back changes of tables. While a backup is restored, the old ones are kept under these names. */
export const ASIDE = "denofy_old__";
export const q = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Runs SQL as it is written in migrations.ts and in extensions. */
export async function runScript(d: Driver, sql: string) {
  for (const s of statements(sql)) await d.query(/^(CREATE|ALTER|DROP)\b/.test(s) ? define(s, d.dialect) : translate(s, d.dialect).sql);
}
export const stepOf = (v: number, kind: Kind): string => { const m = migrations[v]; return typeof m === "string" ? m : m[kind]; };

const HERE: Record<Kind, string> = { postgres: "current_schema()", mysql: "DATABASE()" };
export async function columnsOf(d: Driver): Promise<Map<string, Column[]>> {
  const pg = d.dialect.kind === "postgres", tables = new Map<string, Column[]>();
  const { rows } = await d.query(`SELECT c.table_name AS t, c.column_name AS n, c.data_type AS k, c.character_maximum_length AS m, ${pg ? "c.is_identity" : "c.extra"} AS i FROM information_schema.columns c
    JOIN information_schema.tables x ON x.table_schema = c.table_schema AND x.table_name = c.table_name WHERE c.table_schema = ${HERE[d.dialect.kind]} AND x.table_type = 'BASE TABLE' ORDER BY c.table_name, c.ordinal_position`);
  for (const r of rows) {
    if (!tables.has(r.t)) tables.set(r.t, []);
    tables.get(r.t)!.push({ name: r.n, type: r.k, max: r.k === "longtext" || !r.m ? Infinity : r.m, counted: pg ? r.i === "YES" : /auto_increment/i.test(r.i) });
  }
  return tables;
}
/** The names of tables in these pieces of SQL. */
export const made = (list: string[]) => list.flatMap((s) => [...s.matchAll(/^\s*(?:CREATE TABLE (?:IF NOT EXISTS )?|ALTER TABLE "?\w+"? RENAME TO )"?(\w+)"?/gm)].map((m) => m[1]));
/** Says which step the tables are at, and their names, for older versions. */
export const VERSION_TABLE = "CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, made TEXT)";
export const namesUpTo = (v: number, kind: Kind): string => [...new Set(made(migrations.slice(0, v).map((_, i) => stepOf(i, kind))))].join(" ");
/** The tables of the forum and its extensions. There may be others in the same database, which are none of our business. */
export async function ours(d: Driver, all?: Map<string, Column[]>): Promise<Map<string, Column[]>> {
  all ??= await columnsOf(d);
  if (!all.has("schema_version")) return new Map();
  // A newer version may have made tables that this one doesn't know
  const noted: string = all.get("schema_version")!.some((c) => c.name === "made") ? (await d.query("SELECT made FROM schema_version")).rows[0]?.made ?? "" : "";
  const names = new Set(["schema_version", ...noted.split(" "), ...made(migrations.map((_, v) => stepOf(v, d.dialect.kind))), ...made((await stepsOf(d, all)).map((s) => s.code))]);
  return new Map([...all].filter(([n]) => names.has(n)));
}
export const stepsOf = async (d: Driver, all: Map<string, Column[]>): Promise<{ extension: string; code: string }[]> =>
  all.has("extension_steps") ? (await d.query("SELECT extension, code FROM extension_steps ORDER BY id")).rows.map((r) => ({ extension: r.extension, code: r.code })) : [];
export async function keyOf(d: Driver): Promise<Map<string, string[]>> {
  const keys = new Map<string, string[]>();
  for (const r of (await d.query(`SELECT k.table_name AS t, k.column_name AS n FROM information_schema.table_constraints c JOIN information_schema.key_column_usage k ON k.constraint_schema = c.constraint_schema AND k.constraint_name = c.constraint_name AND k.table_name = c.table_name
    WHERE c.table_schema = ${HERE[d.dialect.kind]} AND c.constraint_type = 'PRIMARY KEY' ORDER BY k.table_name, k.ordinal_position`)).rows) keys.set(r.t, [...keys.get(r.t) ?? [], r.n]);
  return keys;
}

export async function references(d: Driver): Promise<Reference[]> {
  const { rows } = await d.query(d.dialect.kind === "postgres"
    ? `SELECT c.conname AS name, a.relname AS t, x.attname AS n, b.relname AS p, y.attname AS g, c.confdeltype AS r FROM pg_constraint c JOIN pg_class a ON a.oid = c.conrelid JOIN pg_class b ON b.oid = c.confrelid
      JOIN pg_attribute x ON x.attrelid = a.oid AND x.attnum = c.conkey[1] JOIN pg_attribute y ON y.attrelid = b.oid AND y.attnum = c.confkey[1] WHERE c.contype = 'f' AND a.relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema()) ORDER BY 2, 1`
    : `SELECT k.constraint_name AS name, k.table_name AS t, k.column_name AS n, k.referenced_table_name AS p, k.referenced_column_name AS g, r.delete_rule AS r FROM information_schema.key_column_usage k
      JOIN information_schema.referential_constraints r ON r.constraint_schema = k.constraint_schema AND r.constraint_name = k.constraint_name AND r.table_name = k.table_name WHERE k.table_schema = DATABASE() ORDER BY 2, 1`);
  return rows.map((r) => ({ name: r.name, table: r.t, column: r.n, parent: r.p, target: r.g, cascade: r.r === "c" || r.r === "CASCADE" }));
}
/** Rows that point to something that doesn't exist, as a condition for the table `x`. */
export const lost = (r: Reference) => `x.${q(r.column)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${q(r.parent)} y WHERE y.${q(r.target)} = x.${q(r.column)})`;

/* ---------- One at a time ---------- */

// MySQL knows these names on the whole server, and only 64 letters of them
const name = (what: string) => `CONCAT('denofy-${what}-', MD5(DATABASE()))`;
/** Held by whoever changes the tables. */
export const TABLES: Record<Kind, [take: string, leave: string]> = {
  postgres: ["SELECT 1 AS got FROM pg_advisory_lock(7306)", "SELECT 1 AS got FROM pg_advisory_unlock(7306)"],
  mysql: [`SELECT GET_LOCK(${name("tables")}, 60) AS got`, `SELECT RELEASE_LOCK(${name("tables")}) AS got`],
};
/** Running forums each hold one of these, and restoring needs all. More than one runs for a moment when a container is replaced. */
const PLACES = 6;
const takePlace = async (d: Driver, n: number) => !!(await d.query(d.dialect.kind === "postgres" ? `SELECT pg_try_advisory_lock(7307, ${n}) AS got` : `SELECT GET_LOCK(${name(`runs-${n}`)}, 0) AS got`)).rows[0].got;
export async function hold(d: Driver) { for (let n = 0; n < PLACES; n++) if (await takePlace(d, n)) return; }
export async function alone(d: Driver) { for (let n = 0; n < PLACES; n++) if (!await takePlace(d, n)) throw new Error("The forum is still running. Stop it first."); }

/** Looks for damage: reads everything once, and follows what points somewhere. */
export async function damage(d: Driver): Promise<string[]> {
  const found: string[] = [], tables = await ours(d);
  for (const t of tables.keys()) {
    if (d.dialect.kind === "mysql") { for (const r of (await d.query(`CHECK TABLE ${q(t)}`)).rows) if (/error|corrupt/i.test(r.Msg_type) || (r.Msg_type === "status" && r.Msg_text !== "OK")) found.push(`${t}: ${r.Msg_text}`); }
    else try { await d.query(`SELECT SUM(LENGTH(CAST(x.* AS TEXT))) AS n FROM ${q(t)} x`); } catch (e) { found.push(`${t}: ${(e as Error).message}`); }
  }
  for (const r of await references(d)) if (tables.has(r.table)) {
    const { rows: [{ n }] } = await d.query(`SELECT COUNT(*) AS n FROM ${q(r.table)} x WHERE ${lost(r)}`);
    if (n) found.push(`${r.table}: ${n} rows point to something in ${r.parent} that doesn't exist.`);
  }
  return found;
}
