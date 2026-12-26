/** Attempts to log in that failed, so that administrators notice when somebody tries to get into an account. */
import { deviceName } from "./auth.ts";
import { db } from "./db.ts";
import { DAY } from "./util.ts";

const KEEP = 30 * DAY, MOST = 20_000;
export const note = (userId: number | null, step: "password" | "code", agent: string) => db.run("INSERT INTO failed_logins (user_id, step, device, created_at) VALUES (?, ?, ?, ?)", userId, step, deviceName(agent), Date.now());
export const cleanUp = (now = Date.now()) => db.run("DELETE FROM failed_logins WHERE created_at < ? OR id <= ?", now - KEEP, (db.value("SELECT MAX(id) FROM failed_logins") ?? 0) - MOST);
