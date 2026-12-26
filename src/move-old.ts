/** A forum from the time of SQLite moves to the database server, if there is one and the database is empty. Runs before anything else opens the database. */
import { existsSync } from "node:fs";
import { config } from "./config.ts";

if (config.databaseUrl && existsSync(config.oldDb)) {
  const { isEmpty } = await import("./load.ts"), { moveOld, usedSince } = await import("./import/sqlite.ts");
  if (await isEmpty()) await moveOld();
  else if (await usedSince()) {
    console.error(`The forum has moved from ${config.oldDb} to the database server, but an old version has used that file since then. So there are two forums now, and only you can say which one is right:
- The one in the file: restore it like a backup. A copy of the other one is made first. See docs/BACKUPS.md.
- The one on the database server: rename the file.`);
    process.exit(1);
  }
}
