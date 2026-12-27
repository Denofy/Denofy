/**
 * Remembers which accounts were deleted, so that a restored backup doesn't bring them back. The list lies beside the backups and not in the
 * database, because a restore replaces that. It says only which number was deleted, when, and what was to go with it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { logError } from "./errors.ts";
import { deleteUser, isLastAdmin } from "./privacy.ts";
import { DAY } from "./util.ts";

/** Longer than the backups here, for copies elsewhere. */
const KEEP = 365 * DAY;
/** `joined`: numbers are given again after a restore, but nobody else joined in that moment. */
interface Deletion { id: number; joined: number; at: number; posts: boolean; messages: boolean }

const folder = () => config.backupDir || config.dataDir, file = () => join(folder(), "deleted-accounts.jsonl");
function list(): Deletion[] {
  if (!existsSync(file())) return [];
  return readFileSync(file(), "utf8").split("\n").flatMap((line) => { try { return line ? [JSON.parse(line) as Deletion] : []; } catch { return []; } });
}
/** Never throws: the account is already gone. */
function remember(d: Deletion) {
  try {
    mkdirSync(folder(), { recursive: true, mode: 0o700 });
    const all = [...list().filter((x) => x.at > d.at - KEEP && (x.id !== d.id || x.joined !== d.joined)), d], temp = `${file()}.part`;
    writeFileSync(temp, all.map((x) => JSON.stringify(x) + "\n").join(""), { mode: 0o600 });
    renameSync(temp, file());
  } catch (e) { logError("List of deleted accounts", e); }
}

/** Deletes an account for good, also in backups that are restored later. */
export async function deleteAccount(u: Row, more: { posts?: boolean; messages?: boolean } = {}) {
  const d = { id: Number(u.id), joined: Number(u.created_at), at: Date.now(), posts: !!more.posts, messages: !!more.messages };
  await deleteUser(u, d.posts, d.messages);
  remember(d);
}
/** At every start, before anybody can see the forum. Returns how many came back and are gone again. */
export async function repeatDeletions(): Promise<number> {
  let n = 0;
  for (const d of list()) {
    const u = db.get("SELECT * FROM users WHERE id = ? AND created_at = ? AND deleted_at IS NULL", d.id, d.joined);
    if (!u || isLastAdmin(u)) continue;
    try { await deleteUser(u, d.posts, d.messages); n++; } catch (e) { logError("List of deleted accounts", e); }
  }
  return n;
}
