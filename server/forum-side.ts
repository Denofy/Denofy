/** Runs as the user of the forum and tells the updater about the database, which root doesn't touch itself. */
import { mkdirSync, statfsSync } from "node:fs";
import { config } from "../src/config.ts";
import { connect } from "../src/db-driver.ts";
import { columnsOf } from "../src/tables.ts";

const free = (dir: string) => { mkdirSync(dir, { recursive: true, mode: 0o700 }); const s = statfsSync(dir); return s.bavail * s.bsize; };
const d = await connect(config.databaseUrl), one = async (sql: string) => Number(Object.values((await d.query(sql)).rows[0] ?? {})[0] ?? 0);
const step = (await columnsOf(d)).has("schema_version") ? await one("SELECT version FROM schema_version") : 0;
const size = await one(d.dialect.kind === "postgres" ? "SELECT pg_database_size(current_database())" : "SELECT SUM(data_length + index_length) FROM information_schema.tables WHERE table_schema = DATABASE()");
await d.close();
console.log(`\n${JSON.stringify({ step, size, free: Math.min(free(config.dataDir), free(config.backupDir || config.dataDir)), port: config.port, host: config.host })}`);
