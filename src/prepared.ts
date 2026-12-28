/** Texts the team needs again and again, ready to be put into any post or message. */
import type { Access } from "./access.ts";
import { db, type Row } from "./db.ts";

export const MOST = 50, MAX_TITLE = 80, MAX_TEXT = 5000;
/** Whoever moderates somewhere or belongs to the team. */
export const mayUse = (a: Access) => !!a.user && (a.isStaff || a.moderatesAny);
export const all = (): Row[] => db.all("SELECT * FROM prepared_replies ORDER BY position, id");
export const one = (id: number): Row | undefined => db.get("SELECT * FROM prepared_replies WHERE id = ?", id);
/** Below what is already written, with a line between. */
export const below = (body: string, text: string) => body.trim() ? `${body.trimEnd()}\n\n${text}` : text;
