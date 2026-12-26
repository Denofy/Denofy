/** Loads the whole forum without starting it, and connects to the database without changing anything, to find out whether a version runs on this server at all. */
import { connect } from "../src/db-driver.ts";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing. See “From SQLite to a database server” in docs/BACKUPS.md.");
await (await connect(process.env.DATABASE_URL)).close();
process.env.DATABASE_URL = "none:";
await import("../src/app.ts");
console.log("ok");
process.exit(0);
