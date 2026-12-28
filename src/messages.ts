/**
 * What members do with private messages after writing them: change, delete and find them, and add people to a conversation.
 * Starting, writing and leaving are in forum.ts. Whoever is added later sees nothing from before: see since_id.
 */
import { idList, type Access } from "./access.ts";
import { alert } from "./community.ts";
import { db, type Row } from "./db.ts";
import * as files from "./files.ts";
import { arrive, blockedBy, LISTED, render } from "./forum.ts";
import { filterText } from "./hooks.ts";
import { tr } from "./i18n.ts";
import { textOf } from "./markdown.ts";
import { eraseMessages } from "./privacy.ts";
import { isOpen } from "./reports.ts";
import * as S from "./search.ts";
import { MIN } from "./util.ts";

/** Besides the one who started it. */
export const MOST = 10;

/** A message in a conversation this member is part of, with the name of its author. Notes and deleted messages are none. */
export const messageFor = (userId: number, id: number): Row | undefined => db.get(
  `SELECT m.*, w.username FROM messages m JOIN conversation_members x ON x.conversation_id = m.conversation_id AND x.user_id = ? JOIN users w ON w.id = m.user_id
   WHERE m.id = ? AND m.id >= x.since_id AND m.deleted_at IS NULL AND m.added = 0`, userId, id);

/* ---------- Changing and deleting ---------- */

/** As long as own posts can be changed. The oldest messages have no text to change, only the finished HTML. */
export function mayChange(a: Access, m: Row): boolean {
  const minutes = a.minutes(0);
  return a.user?.id === m.user_id && m.body !== null && (!minutes || m.created_at > Date.now() - minutes * MIN);
}
export function changeMessage(m: Row, body: string) {
  db.tx(() => {
    body = filterText(body);
    if (body === m.body) return;
    const r = render(body);
    // The team still has to be able to open what was reported
    const kept = isOpen("message", m.id) ? db.all("SELECT f.key FROM files f JOIN file_uses u ON u.file_id = f.id WHERE u.message_id = ?", m.id).map((f) => f.key as string) : [];
    db.run("UPDATE messages SET html = ?, body = ?, words = ?, edited_at = ? WHERE id = ?", r.html, body, S.lineFor(textOf(r.html)), Date.now(), m.id);
    files.bind("message_id", m.id, [...r.files, ...kept], m.user_id);
  });
}
/** Gone for everybody at once. If it was reported, the text stays until the team has looked at it, but only for the team. */
export function deleteMessage(m: Row) {
  db.run("UPDATE messages SET deleted_at = ?, erase = 1 WHERE id = ?", Date.now(), m.id);
  db.run("DELETE FROM message_reactions WHERE message_id = ?", m.id);
  eraseMessages();
}

/* ---------- Reactions ---------- */

export const reactionsTo = (ids: number[]): Map<number, Row[]> => Map.groupBy(db.all(`SELECT r.*, u.username, u.avatar_at FROM message_reactions r JOIN users u ON u.id = r.user_id WHERE r.message_id IN ${idList(ids)} ORDER BY r.created_at, u.id`), (r) => Number(r.message_id));
/** The same once more takes it back. The author hears about the first one. */
export function reactTo(m: Row, by: Row, type: string) {
  db.tx(() => {
    const old = db.value("SELECT type FROM message_reactions WHERE message_id = ? AND user_id = ?", m.id, by.id);
    db.run("DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?", m.id, by.id);
    if (old === type) return;
    db.run("INSERT INTO message_reactions VALUES (?, ?, ?, ?)", m.id, by.id, type, Date.now());
    const text = () => tr`${by.username} reacted to your message in “${db.value("SELECT title FROM conversations WHERE id = ?", m.conversation_id)}”`, link = `/message/${m.id}`;
    const known = db.get("SELECT 1 FROM alerts WHERE user_id = ? AND link = ? AND kind = 'reaction' AND SUBSTR(text, 1, CHAR_LENGTH(?3)) = ?3", m.user_id, link, `${by.username} `);
    const there = db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", m.conversation_id, m.user_id);
    if (!known && there && !blockedBy(m.user_id).has(by.id)) alert(m.user_id, text, link, "reaction");
  });
}

/* ---------- People ---------- */

export const starterOf = (conversationId: number): number => db.value("SELECT user_id FROM messages WHERE conversation_id = ? ORDER BY id LIMIT 1", conversationId);
/** Why these members can't be added, or an empty string. Whether they take messages from this member is asked where messages are sent. */
export function whyNotAdd(conversationId: number, byId: number, ids: number[]): string {
  const there = new Set(db.all("SELECT user_id FROM conversation_members WHERE conversation_id = ?", conversationId).map((m) => Number(m.user_id)));
  const name = (id: number) => db.value("SELECT username FROM users WHERE id = ?", id) as string;
  const twice = ids.find((id) => there.has(id)), left = ids.find((id) => db.get("SELECT 1 FROM conversation_left WHERE conversation_id = ? AND user_id = ?", conversationId, id));
  if (twice) return tr`${name(twice)} is already part of this conversation.`;
  if (left) return tr`${name(left)} has left this conversation and can't be added again.`;
  // With a third person, a block between two would no longer stop anybody
  const blocker = [...there].find((id) => id !== byId && blockedBy(id).has(byId));
  if (blocker) return tr`${name(blocker)} doesn't accept messages from you.`;
  return there.size - 1 + ids.length > MOST ? tr`A conversation can have ${MOST + 1} participants at most.` : "";
}
/** Everybody sees who joined and when, and the new ones see what comes from now on. */
export function addPeople(conversationId: number, byId: number, ids: number[]): number {
  return db.tx(() => {
    const { id } = db.run("INSERT INTO messages (conversation_id, user_id, html, words, added, created_at) VALUES (?, ?, '', '', 1, ?)", conversationId, byId, Date.now());
    for (const u of ids) db.run("INSERT INTO conversation_members (conversation_id, user_id, since_id, last_read_id) VALUES (?, ?, ?, ?)", conversationId, u, id, id - 1);
    return arrive(conversationId, byId, id);
  });
}
/** Whom each of these notes is about, as far as they are still there. */
export function addedWith(conversationId: number): Map<number, Row[]> {
  return Map.groupBy(db.all("SELECT m.since_id, u.id, u.username FROM conversation_members m JOIN users u ON u.id = m.user_id WHERE m.conversation_id = ? AND m.since_id > 0 ORDER BY u.username_key", conversationId), (m) => Number(m.since_id));
}

/* ---------- Finding ---------- */

export interface Found { /** Conversations with the words in their subject. */ titles: number[]; hits: Row[]; total: number }
export function find(userId: number, q: string, limit: number, offset = 0): Found {
  const match = S.matchFor(q);
  if (!match) return { titles: [], hits: [], total: 0 };
  const mine = `FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id`, line = S.lineSql("x.words", match);
  const titles = db.all(`SELECT c.id, c.title ${mine} WHERE m.user_id = ? AND ${LISTED} ORDER BY c.last_message_id DESC`, userId).filter((c) => S.fitsLine(S.lineFor(c.title), match)).map((c) => Number(c.id));
  const from = `${mine} JOIN messages x ON x.conversation_id = c.id AND x.id >= m.since_id JOIN users w ON w.id = x.user_id WHERE m.user_id = ? AND ${LISTED} AND x.deleted_at IS NULL AND x.added = 0 AND ${line.where}`;
  const hits = db.all(`SELECT x.id, x.conversation_id, x.user_id, x.html, x.created_at, c.title, w.username ${from} ORDER BY x.id DESC LIMIT ? OFFSET ?`, userId, ...line.values, limit, offset)
    .map(({ html, ...x }): Row => ({ ...x, snippet: S.excerpt(textOf(html), match) }));
  return { titles, hits, total: db.value(`SELECT COUNT(*) ${from}`, userId, ...line.values) };
}
/** On which page of its conversation a message is, as this member sees it. */
export const placeOf = (userId: number, m: Row): number => db.value("SELECT COUNT(*) FROM messages x JOIN conversation_members y ON y.conversation_id = x.conversation_id AND y.user_id = ? WHERE x.conversation_id = ? AND x.id >= y.since_id AND x.id <= ?", userId, m.conversation_id, m.id);

let after = 0, prepared = false;
/** Messages from before there was a search get their words little by little, so that nobody has to wait for it. */
export function prepareWords(count = 500) {
  if (prepared) return;
  const list = db.all("SELECT id, html, words FROM messages WHERE id > ? ORDER BY id LIMIT ?", after, count);
  db.tx(() => { for (const m of list) if (m.words === null) db.run("UPDATE messages SET words = ? WHERE id = ?", S.lineFor(textOf(m.html)), m.id); });
  if (list.length) after = Number(list.at(-1)!.id);
  prepared = list.length < count;
}
