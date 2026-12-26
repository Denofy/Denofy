/**
 * Import this first in a test that needs the forum: it gets a database and a folder of its own, and both are gone afterwards.
 * TEST_DATABASE_URL says on which server, with a user that may create databases. See CONTRIBUTING.md.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { connect } from "../src/db-driver.ts";

const server = process.env.TEST_DATABASE_URL;
if (!server) throw new Error("TEST_DATABASE_URL is missing. Tests need a database server, for example postgres://postgres:password@localhost/postgres, see CONTRIBUTING.md.");
const made: string[] = [], name = () => `denofy_test_${process.pid}_${randomBytes(4).toString("hex")}`;
const at = (n: string) => { const u = new URL(server); u.pathname = `/${n}`; return u.href; };
async function ask(...list: string[]) { const d = await connect(server!); try { for (const sql of list) await d.query(sql); return d.dialect.kind; } finally { await d.close(); } }
async function create(n: string) { made.push(n); await ask(server!.startsWith("postgres") ? `CREATE DATABASE ${n} TEMPLATE template0 ENCODING 'UTF8'` : `CREATE DATABASE ${n}`); return at(n); }

/** One more, for tests with several forums. */
export const another = () => create(name());

const first = name(), folder = mkdtempSync(join(tmpdir(), "denofy-test-"));
// Right away, because other modules are loaded while this one waits
process.env.DATABASE_URL = at(first);
process.env.DATA_DIR = folder;
after(async () => {
  await ask(...made.map((n) => server.startsWith("postgres") ? `DROP DATABASE IF EXISTS ${n} WITH (FORCE)` : `DROP DATABASE IF EXISTS ${n}`));
  rmSync(folder, { recursive: true, force: true });
});
await create(first);
