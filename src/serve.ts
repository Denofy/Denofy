import { server } from "./app.ts";
import { config } from "./config.ts";
import { db } from "./db.ts";
import { startMailer } from "./mail.ts";
import { startJobs } from "./jobs.ts";
import { watchLoad } from "./guard.ts";
import { logError } from "./errors.ts";
import { queueDigests } from "./mails.ts";
import { closeAll } from "./live.ts";
import { flush } from "./stats.ts";
import { needsSetup } from "./auth.ts";
import { repeatDeletions } from "./deletions.ts";

// Before anybody can look: accounts that a restored backup has brought back
const gone = await repeatDeletions();
if (gone) console.log(`Deleted ${gone} account${gone === 1 ? "" : "s"} again that a backup had brought back.`);
db.hold();
server.listen(config.port, config.host, () => {
  const at = `http://${config.host === "127.0.0.1" ? "localhost" : config.host}:${config.port}`;
  console.log(`Denofy is running at ${at}`);
  startMailer(queueDigests);
  startJobs();
  watchLoad();
  if (config.dev) void import("./develop.ts").then((d) => d.watchThemes());
  if (needsSetup()) console.log(`No account yet. Create the first one now, it administers the forum: ${at}/setup`);
});
// After an unexpected error the state is unknown. Note it and stop; systemd or Docker starts a fresh process.
process.on("uncaughtException", (e) => { logError("Crash", e); process.exit(1); });
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    const end = () => { flush(); db.close(); process.exit(0); };
    closeAll();
    server.close(end);
    server.closeIdleConnections();
    setTimeout(end, 3000).unref();
  });
}
