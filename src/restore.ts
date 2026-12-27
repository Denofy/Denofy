/** Restores a backup, or takes over a forum.db from the time of SQLite. The forum has to be stopped. Usage: npm run restore -- <file> */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { list } from "./backup-files.ts";
import { config } from "./config.ts";
import { restore } from "./load.ts";

/** Only for the updater, which takes back an update right after the backup. */
const fresh = process.argv.includes("--fresh"), keep = !process.argv.includes("--without-copy");
const name = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!name) {
  console.log("Usage: npm run restore -- <file>\n\nAvailable backups:");
  for (const f of list()) console.log(`  ${f.name}  ${(f.size / 1024 / 1024).toFixed(1)} MB`);
  process.exit(1);
}
try {
  const { kept, left } = await restore(existsSync(name) ? name : join(config.backupDir, name), { fresh, keep });
  for (const [t, n] of Object.entries(left)) console.log(`Left out because it didn't fit: ${n} from ${t}`);
  console.log(`Restored ${name}. Start the forum again.${kept ? `\nThe previous database is kept as ${kept}` : ""}`);
  if (!fresh) console.log("Accounts that were deleted after this backup are deleted again at the start, as far as the list beside the backups knows them. Single posts are back. Delete them again if people asked for it.");
} catch (e) {
  console.error(`Not restored, nothing was changed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
