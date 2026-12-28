/** Makes backups while the forum is running. */
import { config } from "./config.ts";
import { list, save, tidy } from "./backup-files.ts";
import * as elsewhere from "./elsewhere.ts";
import { saveSettings, settings } from "./settings.ts";
import { DAY, HOUR } from "./util.ts";

let running: Promise<string> | undefined;
export function backup(note = ""): Promise<string> {
  if (!config.backupDir) return Promise.reject(new Error("Backups are turned off."));
  return running ??= (async () => {
    const path = await save(note);
    tidy();
    return path;
  })().finally(() => { running = undefined; });
}

let retryAt = 0;
/** Once a day, counted from the last backup, so that restarts don't matter. */
export async function dailyBackup(now = Date.now()): Promise<boolean> {
  if (!config.backupDir || now < retryAt || now - (list().find((f) => !f.note)?.at ?? 0) < DAY) return false;
  retryAt = now + HOUR; // after a failure
  await backup();
  retryAt = 0;
  return true;
}

let copying: ReturnType<typeof elsewhere.copy> | undefined, copyAt = 0;
/** Takes the newest backup and new files to the other place. */
export const copyNow = () => copying ??= elsewhere.copy().then((r) => { saveSettings({ copiedAt: String(r.at) }); return r; }).finally(() => { copying = undefined; });
/** Whenever there is a backup that isn't there yet. After a failure it waits for an hour. */
export async function copyDue(now = Date.now()): Promise<boolean> {
  if (!config.backupCopy || copying || now < copyAt || (list().find((f) => !f.note.startsWith("before-restore"))?.at ?? 0) <= Number(settings().copiedAt)) return false;
  copyAt = now + HOUR;
  await copyNow();
  copyAt = 0;
  return true;
}
