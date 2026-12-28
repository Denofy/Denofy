/** Fetches a copy of the backups from another place, see elsewhere.ts. Usage: npm run fetch-copy -- [latest | <file>] */
import { fetchSet, sets } from "./elsewhere.ts";

const which = process.argv[2] ?? "";
try {
  if (!which) {
    const all = await sets();
    console.log(`Usage: npm run fetch-copy -- latest, or the name of one of these:\n${all.map((s) => `  ${s.backup}  with ${s.files} files`).join("\n") || "  There are no copies yet."}`);
    process.exit(1);
  }
  const { backup, files, missing } = await fetchSet(which === "latest" ? "" : which);
  for (const m of missing) console.log(`Missing there: ${m}`);
  console.log(`Fetched ${backup} and ${files} uploaded files. Now stop the forum if it runs, and restore the database:\n  npm run restore -- ${backup}`);
} catch (e) {
  console.error(`Not fetched: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
