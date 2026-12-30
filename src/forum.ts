/** Domain logic: topics, posts, reactions, notifications, moderation. Knows nothing about HTTP. */
import { inLanguage, tr } from "./i18n.ts";
import { Access, idList } from "./access.ts";
import { nameKey } from "./auth.ts";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import { emit, filterText } from "./hooks.ts";
import { attachedOf, setAttached, type Attached } from "./attached.ts";
import * as files from "./files.ts";
import { cardOf, ownTitle, queueLinks } from "./links.ts";
import { readable, renderMarkdown, textOf, withoutSpoilers } from "./markdown.ts";
import { alert, notMuted, watchers } from "./community.ts";
import { tellTopic, tellUser } from "./live.ts";
import { copyStops } from "./stops.ts";
import { moveNotes } from "./topic-care.ts";
import { checkText } from "./rules.ts";
import { FORUMS_ONLY, saveExtras, storedText, type Values } from "./areas.ts";
import { place, pushed, wants } from "./notices.ts";
import * as S from "./search.ts";
import { agreeSince, LABELS, saveSettings, settings } from "./settings.ts";
import { forgetXp } from "./levels.ts";
import { REGULAR, trustOf } from "./trust.ts";
import { plural } from "./util.ts";

export const REACTIONS: Record<string, { label: string; icon: string }> = {
  thanks: { label: "Thanks", icon: "🙏" },
  helpful: { label: "Helpful", icon: "💡" },
  strong: { label: "Strong", icon: "💪" },
  haha: { label: "Haha", icon: "😄" },
  hmm: { label: "Hmm", icon: "🤔" },
};
export interface Reaction { key: string; label: string; icon: string; on: boolean }
/** The reactions of this forum in their order. Those that are turned off still show up where somebody used them. */
export function reactions(): Reaction[] {
  const own = settings().reactions;
  return own ? JSON.parse(own) : Object.entries(REACTIONS).map(([key, r]) => ({ key, ...r, on: true }));
}
export const isReaction = (key: string) => reactions().some((r) => r.key === key && r.on);

/** Finds members by an earlier name, too. */
export const lookupUser = (name: string) =>
  (db.get("SELECT id, username FROM users WHERE username_key = ? AND deleted_at IS NULL", nameKey(name))
    ?? db.get("SELECT u.id, u.username FROM old_names o JOIN users u ON u.id = o.user_id WHERE o.name_key = ? AND u.deleted_at IS NULL ORDER BY o.id LIMIT 1", nameKey(name))) as { id: number; username: string } | undefined;
/* ---------- Mentioning groups ---------- */

/** Names of groups may have spaces, a mention can't: @Helping-hands. */
export const handleOf = (name: string) => name.trim().replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 24);
/** More would be a message to everybody. */
export const MOST_IN_GROUP = 200;
export const mentionable = () => db.all("SELECT * FROM groups WHERE mentions <> '' AND id NOT IN (1, 2) ORDER BY id").filter((g) => handleOf(g.name).length >= 3);
export const lookupGroup = (name: string) => { const key = nameKey(name), g = mentionable().find((x) => nameKey(handleOf(x.name)) === key); return g && { id: Number(g.id), username: handleOf(g.name), group: true }; };
const inGroup = "u.deleted_at IS NULL AND (u.group_id = ?1 OR EXISTS (SELECT 1 FROM user_groups x WHERE x.user_id = u.id AND x.group_id = ?1))";
export function mayMention(u: Row, g: Row): boolean {
  if (g.mentions === "all" || (g.mentions && db.get("SELECT 1 FROM groups WHERE id = ? AND is_staff = 1", u.group_id))) return true;
  return g.mentions === "members" && !!db.get(`SELECT 1 FROM users u WHERE ${inGroup} AND u.id = ?2`, g.id, u.id);
}
/** Whom a mention of these groups reaches, if this member may mention them. */
function peopleIn(groups: number[], byId: number): number[] {
  const by = groups.length ? db.get("SELECT * FROM users WHERE id = ?", byId) : undefined;
  return by ? mentionable().filter((g) => groups.includes(Number(g.id)) && mayMention(by, g)).slice(0, 5).flatMap((g) => db.all(`SELECT u.id FROM users u WHERE ${inGroup} AND u.banned_at IS NULL ORDER BY u.last_seen_at DESC LIMIT ${MOST_IN_GROUP}`, g.id).map((u) => Number(u.id))) : [];
}
export const render = (body: string) => renderMarkdown(body, (name) => lookupUser(name) ?? lookupGroup(name), { card: cardOf, own: ownTitle, file: files.infoOf });
/** Pictures of a text that say nothing to people who can't see them. */
const bare = (body: string): string[] => /\]\(/.test(body) ? renderMarkdown(body, () => undefined, { file: files.infoOf }).bare : [];
/** Where descriptions are required, every new picture needs one. Those that were in the text `before` may stay as they are. */
export function checkPictures(body: string, before = ""): string {
  if (settings().describePictures !== "1") return "";
  const list = bare(body), old = list.length ? bare(before) : [];
  return list.some((x) => !old.includes(x)) ? "A picture in your text has no description. Click it and say what it shows, for people who can't see it, or tick “Only decoration”. In the plain text, the description stands between the brackets: ![What it shows](…), or ![-](…) for decoration." : "";
}
/** Shows newly found link titles in a post that is already there. */
export function renderAgain(postId: number) {
  const p = db.get("SELECT body FROM posts WHERE id = ?", postId);
  if (p) db.run("UPDATE posts SET html = ? WHERE id = ?", render(p.body).html, postId);
}

export function checkTitle(t: string): string {
  if (t.length < 3) return "The title needs at least 3 characters.";
  if (t.length > 120) return "The title can have at most 120 characters.";
  return "";
}
export function checkBody(b: string): string {
  if (!b) return "Write something in the text box first.";
  if (b.length > config.maxPostLength) return tr`The text is too long. The limit is ${config.maxPostLength} characters, yours has ${b.length}.`;
  return "";
}

/* ---------- Counters ---------- */

function refreshTopic(id: number) {
  const last = db.get(
    `SELECT p.id, p.user_id, p.created_at FROM posts p JOIN topics t ON t.id = p.topic_id
     WHERE p.topic_id = ? AND (p.deleted_at IS NULL OR p.id = t.first_post_id) ORDER BY p.id DESC LIMIT 1`, id)!;
  const bot = Number(settings().botId);
  if (bot) db.run("UPDATE topics SET bot_replies = (SELECT COUNT(*) FROM posts WHERE topic_id = topics.id AND user_id = ? AND deleted_at IS NULL) WHERE id = ?", bot, id);
  db.run(
    `UPDATE topics SET last_post_id = ?, last_post_at = ?, last_user_id = ?,
       reply_count = (SELECT COUNT(*) FROM posts WHERE topic_id = topics.id AND deleted_at IS NULL AND id <> topics.first_post_id)
     WHERE id = ?`, last.id, last.created_at, last.user_id, id);
}
function refreshForum(id: number) {
  const n = db.get("SELECT COUNT(*) topics, COALESCE(SUM(reply_count + 1), 0) posts FROM topics WHERE forum_id = ? AND deleted_at IS NULL", id)!;
  const last = db.get("SELECT id FROM topics WHERE forum_id = ? AND deleted_at IS NULL ORDER BY last_post_id DESC LIMIT 1", id);
  db.run("UPDATE nodes SET topic_count = ?, post_count = ?, last_topic_id = ? WHERE id = ?", n.topics, n.posts, last?.id ?? null, id);
}
function refreshUser(id: number) {
  forgetXp(id);
  db.run(
    `UPDATE users SET post_count = (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id = p.topic_id
       WHERE p.user_id = users.id AND p.deleted_at IS NULL AND t.deleted_at IS NULL) WHERE id = ?`, id);
}

/** Everyone this member has blocked. Team members always get through. */
export const blockedBy = (userId: number): Set<number> => new Set(db.all(
  "SELECT b.blocked_id id FROM blocks b JOIN users u ON u.id = b.blocked_id JOIN groups g ON g.id = u.group_id WHERE b.user_id = ? AND g.is_staff = 0", userId).map((r) => r.id));

/* ---------- Notifications ---------- */

type NoticeType = "topic" | "mention" | "reply" | "reaction" | "solution" | "solved";
function notify(userId: number, actorId: number, type: NoticeType, postId: number) {
  if (userId === actorId || blockedBy(userId).has(actorId)) return;
  const to = place(userId, type);
  if (!to) return;
  db.run("INSERT INTO notifications (user_id, actor_id, type, post_id, created_at, hidden) VALUES (?, ?, ?, ?, ?, ?)", userId, actorId, type, postId, Date.now(), to.hidden);
  tellUser(userId, to.push);
}
/** A title as the text of a link in Markdown, where square brackets can't stand. */
const nameIn = (title: string) => title.replace(/[\\[\]]/g, (c) => ({ "[": "(", "]": ")" })[c] ?? "/");
/** Questions about a download get a topic of their own, if its area says where. Never for private ones: the title would tell others. */
function openSupport(topic: Row) {
  const t = db.get("SELECT t.*, n.support_id, n.private_topics FROM topics t JOIN nodes n ON n.id = t.forum_id WHERE t.id = ? AND n.kind = 'downloads'", topic.id);
  if (!t?.support_id || t.support_topic_id || t.private_topics || !db.get("SELECT 1 FROM nodes WHERE id = ? AND type = 'forum' AND kind = '' AND private_topics = 0", t.support_id)) return;
  const id = createTopic(t.support_id, t.user_id, t.title, inLanguage(settings().language, () => tr`Questions and answers about [${nameIn(t.title)}](/topic/${t.id}).`));
  db.run("UPDATE topics SET support_topic_id = ? WHERE id = ?", id, t.id);
}
/** Tells everybody on the list who may see the topic. A few queries for all together: one by one, a topic with a thousand followers would stop the forum for seconds. */
function notifyAll(everybody: number[], actorId: number, type: NoticeType, topicId: number, postId: number) {
  const topic = db.get("SELECT * FROM topics WHERE id = ?", topicId), ids = [...new Set(everybody)].filter((id) => id !== actorId);
  if (!topic) return;
  const known = new Map<string, boolean>(), since = agreeSince();
  for (let i = 0; i < ids.length; i += 500) {
    const some = idList(ids.slice(i, i + 500)), numbers = (sql: string, ...v: number[]) => new Set(db.all(sql, ...v).map((r) => Number(r.user_id)));
    const blocking = numbers(`SELECT b.user_id FROM blocks b JOIN users u ON u.id = b.blocked_id JOIN groups g ON g.id = u.group_id WHERE b.blocked_id = ? AND g.is_staff = 0 AND b.user_id IN ${some}`, actorId);
    const special = numbers(`SELECT DISTINCT user_id FROM member_rights WHERE user_id IN ${some}`);
    const groups = Map.groupBy(db.all(`SELECT user_id, group_id FROM user_groups WHERE user_id IN ${some} ORDER BY group_id`), (r) => Number(r.user_id));
    // Members of the same groups see the same, unless there are exceptions for them or it is their own topic
    const sees = (u: Row) => {
      const key = u.id === topic.user_id || special.has(u.id) ? `=${u.id}` : `${u.group_id} ${!!u.totp_at} ${!!u.email_verified_at} ${since > (u.rules_at ?? 0)} ${groups.get(u.id)?.map((g) => g.group_id) ?? ""}`;
      return known.get(key) ?? known.set(key, new Access(u).sees(topic)).get(key)!;
    };
    const told = db.all(`SELECT * FROM users WHERE id IN ${some} ORDER BY id`).filter((u) => !blocking.has(u.id) && sees(u)).flatMap((u) => { const to = place(u, type); return to ? [{ id: Number(u.id), ...to }] : []; });
    if (told.length) db.run(`INSERT INTO notifications (user_id, actor_id, type, post_id, created_at, hidden) VALUES ${told.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`, ...told.flatMap((t) => [t.id, actorId, type, postId, Date.now(), t.hidden]));
    for (const t of told) tellUser(t.id, t.push);
  }
}
function announce(topic: Row, postId: number, authorId: number, r: { mentions: number[]; groups: number[]; links: string[] }) {
  queueLinks(postId, topic.forum_id, r.links);
  tellTopic(topic.id);
  emit(db.value("SELECT first_post_id FROM topics WHERE id = ?", topic.id) === postId ? "topic.published" : "post.published", { topicId: topic.id, postId });
  if (db.value("SELECT first_post_id FROM topics WHERE id = ?", topic.id) === postId) openSupport(topic);
  const mentioned = [...r.mentions.slice(0, 20), ...peopleIn(r.groups, authorId)], told = new Set(mentioned);
  notifyAll(mentioned, authorId, "mention", topic.id, postId);
  // At most one unread reply notification per topic, or the list would overflow. Unread comments don't hide a new version.
  const version = db.get("SELECT 1 FROM versions WHERE post_id = ?", postId) ? " AND EXISTS (SELECT 1 FROM versions v WHERE v.post_id = n.post_id)" : "";
  const followers = db.all(
    `SELECT user_id FROM follows f WHERE topic_id = ? AND NOT EXISTS (SELECT 1 FROM watches w WHERE w.user_id = f.user_id AND w.kind = 'member' AND w.ref = ? AND w.level < 0) AND NOT EXISTS (
       SELECT 1 FROM notifications n JOIN posts p ON p.id = n.post_id
       WHERE n.user_id = f.user_id AND n.type = 'reply' AND n.read_at IS NULL AND p.topic_id = f.topic_id${version})`, topic.id, authorId).map((f) => Number(f.user_id));
  notifyAll(followers.filter((id) => !told.has(id)), authorId, "reply", topic.id, postId);
  if (db.value("SELECT first_post_id FROM topics WHERE id = ?", topic.id) !== postId) return;
  notifyAll(watchers(topic.id).filter((id) => !told.has(id)), authorId, "topic", topic.id, postId);
}
/** Only notifications about posts the member may (still) see. */
const noticeWhere = (a: Access) =>
  `n.user_id = ${Number(a.user!.id)} AND p.deleted_at IS NULL AND t.deleted_at IS NULL AND ${a.topics}`;
const NOTICE_FROM = "FROM notifications n JOIN posts p ON p.id = n.post_id JOIN topics t ON t.id = p.topic_id JOIN users u ON u.id = n.actor_id";
/** The version of a download that a reply announces. */
const VERSION = "(SELECT v.name FROM versions v WHERE v.post_id = n.post_id AND n.type = 'reply') version";
export const unreadNotices = (a: Access): number => db.value(`SELECT COUNT(*) ${NOTICE_FROM} WHERE ${noticeWhere(a)} AND n.read_at IS NULL AND n.hidden = 0`) +
  db.value("SELECT COUNT(*) FROM decisions WHERE user_id = ? AND read_at IS NULL", a.user!.id) +
  db.value("SELECT COUNT(*) FROM reports WHERE user_id = ? AND outcome <> '' AND seen_at IS NULL", a.user!.id) +
  db.value("SELECT COUNT(*) FROM alerts WHERE user_id = ? AND read_at IS NULL AND hidden = 0", a.user!.id);
/** What is new and may come as a message from the browser, newest first. What isn't shown on the site counts for a day. */
export function newsToPush(a: Access, now = Date.now()): Row[] {
  const u = a.user!, fresh = (x: string) => `${x}.read_at IS NULL AND (${x}.hidden = 0 OR ${x}.created_at > ${now - 86400_000})`;
  return [
    ...db.all(`SELECT 'notice' source, n.id, n.type, t.title, u.username, n.created_at, ${VERSION} ${NOTICE_FROM} WHERE ${noticeWhere(a)} AND ${fresh("n")} AND ${pushed(u, "n.type")}`),
    ...db.all(`SELECT 'alert' source, x.id, x.text title, x.created_at FROM alerts x WHERE x.user_id = ? AND ${fresh("x")} AND ${pushed(u, "x.kind")}`, u.id),
    ...(wants(u, "push", "decision") ? db.all("SELECT 'decision' source, decisions.* FROM decisions WHERE user_id = ? AND read_at IS NULL", u.id) : []),
    ...(wants(u, "push", "message") ? db.all(`SELECT 'message' source, c.id, c.title, x.created_at, w.username FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id JOIN messages x ON x.id = c.last_message_id JOIN users w ON w.id = x.user_id
      WHERE m.user_id = ? AND x.id > m.last_read_id AND x.user_id <> m.user_id`, u.id) : []),
  ].sort((x, y) => y.created_at - x.created_at);
}
export const notices = (a: Access, limit = 60, show: "all" | "unread" | "mentions" = "all") =>
  db.all(`SELECT n.*, t.title, p.html, u.username, u.avatar_at, ${VERSION} ${NOTICE_FROM} WHERE ${noticeWhere(a)} AND n.hidden = 0${{ all: "", unread: " AND n.read_at IS NULL", mentions: " AND n.type = 'mention'" }[show]} ORDER BY n.id DESC LIMIT ?`, limit);

export const unreadNoticesToMail = (a: Access, from: number, until: number) =>
  db.all(`SELECT n.type, n.post_id, t.title, u.username, ${VERSION} ${NOTICE_FROM} WHERE ${noticeWhere(a)} AND n.read_at IS NULL AND n.mailed_at IS NULL AND n.created_at BETWEEN ? AND ? ORDER BY n.id`, from, until);

/* ---------- Writing ---------- */

function insertPost(topicId: number, userId: number, body: string, searchTitle: string) {
  const r = render(body);
  const { id } = db.run("INSERT INTO posts (topic_id, user_id, body, html, created_at) VALUES (?, ?, ?, ?, ?)", topicId, userId, body, r.html, Date.now());
  S.put(id, searchTitle, withoutSpoilers(body));
  files.bind("post_id", id, r.files, userId);
  return { id, mentions: r.mentions, groups: r.groups, links: r.links };
}

/** New members wait for approval if the administration has turned that on, and so do texts that match a rule. */
export const needsApproval = (a: Access, forumId: number, body: string) =>
  !a.can("free", forumId) && (!!a.user!.held || (trustOf(a.user!) < REGULAR && checkText(body) === "hold") || a.user!.post_count < Number(settings().approval) || linksHeld(a, forumId, body));

/** Spammers often post something harmless first and add their link later, so this also applies to edits. */
export const linksHeld = (a: Access, forumId: number, body: string) =>
  !a.can("free", forumId) && a.user!.post_count < Number(settings().holdLinks) && outsideLinks(body).length > 0;
export function outsideLinks(body: string): string[] {
  const own = new URL(config.siteUrl).host;
  return (body.match(/(?:https?:\/\/|\bwww\.)[^\s<>()\[\]"]+/gi) ?? []).filter((l) => {
    try { return new URL(/^www/i.test(l) ? `http://${l}` : l).host !== own; } catch { return true; }
  });
}

/** Tells everybody who may approve something in this forum that it waits. Once a day at most until they look, however much arrives. */
function tellApprovers(forumId: number, authorId: number) {
  const now = Date.now(), groups = `(SELECT id FROM groups WHERE is_staff = 1 OR is_admin = 1 UNION SELECT group_id FROM permissions WHERE moderate > 0 UNION SELECT group_id FROM fine_rights WHERE name IN ('approve', 'moderate') AND value > 0)`;
  for (const u of db.all(`SELECT * FROM users u WHERE u.id <> ? AND u.deleted_at IS NULL AND u.is_bot = 0 AND (u.banned_at IS NULL OR u.banned_until <= ?)
    AND (u.group_id IN ${groups} OR EXISTS (SELECT 1 FROM user_groups x WHERE x.user_id = u.id AND x.group_id IN ${groups}) OR EXISTS (SELECT 1 FROM member_rights m WHERE m.user_id = u.id AND m.name IN ('approve', 'moderate') AND m.value > 0))
    AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.user_id = u.id AND a.kind = 'waiting' AND a.read_at IS NULL AND a.created_at > ?) ORDER BY u.id LIMIT 100`, authorId, now, now - 86400_000))
    if (new Access(u).can("approve", forumId)) alert(u.id, () => tr("Something new waits for your approval"), "/mod?show=approval", "waiting");
}
/** The same text from the same person at the same place a moment ago: a button pressed twice. Returns its topic and post. */
export function sentAlready(userId: number, body: string, at: { topicId: number } | { forumId: number; title: string }): { topic_id: number; id: number } | undefined {
  const [where, values] = "topicId" in at ? ["t.id = ? AND p.id <> t.first_post_id", [at.topicId]] as const : ["t.forum_id = ? AND t.title = ? AND p.id = t.first_post_id", [at.forumId, filterText(at.title)]] as const;
  return db.get(`SELECT p.id, p.topic_id FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = ? AND p.created_at > ? AND p.body = ? AND ${where}
    AND (p.deleted_at IS NULL OR p.pending = 1) AND (t.deleted_at IS NULL OR t.pending = 1) LIMIT 1`, userId, Date.now() - 60_000, filterText(body), ...values) as { topic_id: number; id: number } | undefined;
}

export interface PollInput { question: string; options: string[]; multi: boolean; days: number; /** With several answers: at most this many. */ most?: number; change?: boolean; names?: boolean; later?: boolean }
/** More would only be noise. */
export const MAX_LABELS = 3;
export interface TopicExtras { labelIds?: number[]; pending?: boolean; poll?: PollInput; summary?: string; values?: Values; attached?: Attached }

/** What the search finds a post by. For the first one, that includes summary and fields of its topic. */
export const searchable = (post: Row, topic: Row, body: string) => withoutSpoilers(body) + (post.id === topic.first_post_id ? `\n${storedText(topic.id)}` : "").trimEnd();
/** Summary and fields of an article or entry. */
export function setExtras(topicId: number, x: Pick<TopicExtras, "summary" | "values">) {
  if (x.summary === undefined && !x.values) return;
  db.tx(() => {
    saveExtras(topicId, x);
    const t = db.get("SELECT * FROM topics WHERE id = ?", topicId)!, p = db.get("SELECT id, body FROM posts WHERE id = ?", t.first_post_id);
    if (p) S.change(p.id, { body: searchable(p, t, p.body) });
  });
}

export function createTopic(forumId: number, userId: number, title: string, body: string, x: TopicExtras = {}): number {
  title = filterText(title); body = filterText(body);
  const pending = !!x.pending;
  const { id, postId } = db.tx(() => {
    const now = Date.now();
    const { id } = db.run(
      "INSERT INTO topics (forum_id, user_id, title, created_at, last_post_at, last_user_id, pending, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      forumId, userId, title, now, now, userId, pending ? 1 : 0, pending ? now : null);
    setLabels(id, x.labelIds ?? []);
    const p = insertPost(id, userId, body, title);
    db.run("UPDATE topics SET first_post_id = ? WHERE id = ?", p.id, id);
    if (x.attached) setAttached(p.id, x.attached, userId);
    setExtras(id, { summary: x.summary ?? (x.attached ? "" : undefined), values: x.values });
    refreshTopic(id); refreshForum(forumId); refreshUser(userId);
    follow(userId, id, true); markRead(userId, id, p.id);
    if (x.poll) {
      db.run("INSERT INTO polls (topic_id, question, multi, closes_at, most, change, names, later) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, filterText(x.poll.question), x.poll.multi ? 1 : 0, x.poll.days ? now + x.poll.days * 86400_000 : null, x.poll.multi ? x.poll.most ?? 0 : 0, Number(!!x.poll.change), Number(!!x.poll.names), Number(!!x.poll.later));
      for (const o of x.poll.options) db.run("INSERT INTO poll_options (topic_id, text) VALUES (?, ?)", id, filterText(o));
    }
    if (pending) tellApprovers(forumId, userId); else announce({ id, forum_id: forumId }, p.id, userId, p);
    return { id, postId: p.id };
  });
  emit("topic.created", { topicId: id, postId, userId, pending });
  return id;
}

export function createReply(topic: Row, userId: number, body: string, pending = false, attached?: Attached): number {
  body = filterText(body);
  const postId = db.tx(() => {
    const p = insertPost(topic.id, userId, body, "");
    if (attached) setAttached(p.id, attached, userId);
    follow(userId, topic.id, true); markRead(userId, topic.id, p.id); // also while it waits for approval, like a new topic
    if (pending) {
      db.run("UPDATE posts SET pending = 1, deleted_at = ? WHERE id = ?", Date.now(), p.id);
      tellApprovers(topic.forum_id, userId);
      return p.id;
    }
    refreshTopic(topic.id); refreshForum(topic.forum_id); refreshUser(userId);
    announce(topic, p.id, userId, p);
    return p.id;
  });
  emit("post.created", { topicId: topic.id, postId, userId, pending });
  return postId;
}

export function editPost(post: Row, topic: Row, editorId: number, body: string, title?: string) {
  body = filterText(body);
  if (title !== undefined) title = filterText(title);
  db.tx(() => {
    if (title !== undefined && title !== topic.title) {
      db.run("UPDATE topics SET title = ? WHERE id = ?", title, topic.id);
      S.change(post.id, { title });
      // The support topic of a download follows it, unless somebody gave it a name of its own, or others may no longer know the name
      const s = topic.support_topic_id && !isPrivate(topic.forum_id) && db.get("SELECT * FROM topics WHERE id = ? AND title = ?", topic.support_topic_id, topic.title), first = s && db.get("SELECT * FROM posts WHERE id = ?", s.first_post_id);
      if (first) editPost(first, s, editorId, first.body.replace(`[${nameIn(topic.title)}](/topic/${topic.id})`, () => `[${nameIn(title)}](/topic/${topic.id})`), title);
    }
    if (body === post.body) return;
    const now = Date.now();
    const r = render(body);
    db.run("INSERT INTO revisions (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)", post.id, post.edited_by ?? post.user_id, post.body, post.edited_at ?? post.created_at);
    db.run("UPDATE posts SET body = ?, html = ?, edited_at = ?, edited_by = ? WHERE id = ?", body, r.html, now, editorId, post.id);
    S.change(post.id, { body: searchable(post, topic, body) });
    files.bind("post_id", post.id, r.files, editorId);
    if (!post.deleted_at) queueLinks(post.id, topic.forum_id, r.links);
    if (!post.deleted_at && !topic.deleted_at) emit("post.edited", { topicId: topic.id, postId: post.id, byId: editorId });
  });
}

/** Pictures, version or stars of a post. A change counts like one of the text: people see it, and the post can be reported again. */
export function editAttached(post: Row, topic: Row, editorId: number, x: Attached) {
  db.tx(() => {
    const before = JSON.stringify(attachedOf(post.id));
    setAttached(post.id, x, editorId);
    if (JSON.stringify(attachedOf(post.id)) === before) return;
    db.run("UPDATE posts SET edited_at = ?, edited_by = ? WHERE id = ?", Date.now(), editorId, post.id);
    const now = db.get("SELECT p.body, t.summary FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = ?", post.id)!;
    if (post.id === topic.first_post_id) setExtras(topic.id, { summary: now.summary }); // the search finds captions
    if (!post.deleted_at && !topic.deleted_at && now.body === post.body) emit("post.edited", { topicId: topic.id, postId: post.id, byId: editorId });
  });
}

/** A moderator has approved something, so a hit in a spam database no longer counts. The author has waited for it. */
function approved(userId: number, title: string, postId: number) {
  db.run("UPDATE users SET held = 0 WHERE id = ?", userId);
  alert(userId, () => tr`Your post in ${title} was approved`, `/post/${postId}`);
}

export function setPostDeleted(post: Row, topic: Row, byId: number, deleted: boolean) {
  db.tx(() => {
    db.run("UPDATE posts SET pending = 0, deleted_at = ?, deleted_by = ? WHERE id = ?", deleted ? Date.now() : null, deleted ? byId : null, post.id);
    if (deleted && topic.solution_id === post.id) db.run("UPDATE topics SET solution_id = NULL WHERE id = ?", topic.id);
    if (!deleted) refreshFirst(topic.id);
    refreshTopic(topic.id); refreshForum(topic.forum_id); refreshUser(post.user_id);
    if (post.pending === 1 && !deleted) { approved(post.user_id, topic.title, post.id); announce(topic, post.id, post.user_id, render(post.body)); }
    else gone("post", post, { topicId: topic.id, postId: post.id }, deleted, byId);
  });
}

export function setTopicDeleted(topic: Row, deleted: boolean, byId: number | null = null) {
  db.tx(() => {
    db.run("UPDATE topics SET pending = 0, deleted_at = ?, deleted_by = ? WHERE id = ?", deleted ? Date.now() : null, deleted ? byId : null, topic.id);
    refreshForum(topic.forum_id);
    for (const u of db.all("SELECT DISTINCT user_id FROM posts WHERE topic_id = ?", topic.id)) refreshUser(u.user_id);
    if (topic.pending === 1 && !deleted) {
      approved(topic.user_id, topic.title, topic.first_post_id);
      const first = db.get("SELECT * FROM posts WHERE id = ?", topic.first_post_id)!;
      announce(topic, first.id, first.user_id, render(first.body));
    } else gone("topic", topic, { topicId: topic.id, postId: topic.first_post_id }, deleted, byId);
  });
}
/** Tells extensions, if anything changes for readers. `was` is the post or topic before. */
function gone(what: "post" | "topic", was: Row, ids: { topicId: number; postId: number }, deleted: boolean, byId: number | null) {
  if (deleted === !!was.deleted_at) return;
  if (deleted) emit(`${what}.removed`, { ...ids, byId }); else emit(`${what}.restored`, ids);
}
/** Hides a post or topic until a moderator has looked at the reports. */
export function hide(post: Row, topic: Row) {
  db.tx(() => {
    if (post.id === topic.first_post_id) {
      db.run("UPDATE topics SET pending = 2, deleted_at = ? WHERE id = ?", Date.now(), topic.id);
      for (const u of db.all("SELECT DISTINCT user_id FROM posts WHERE topic_id = ?", topic.id)) refreshUser(u.user_id);
    } else {
      db.run("UPDATE posts SET pending = 2, deleted_at = ? WHERE id = ?", Date.now(), post.id);
      refreshTopic(topic.id); refreshUser(post.user_id);
    }
    refreshForum(topic.forum_id);
    if (post.id === topic.first_post_id) gone("topic", topic, { topicId: topic.id, postId: post.id }, true, null); else gone("post", post, { topicId: topic.id, postId: post.id }, true, null);
  });
}

/* ---------- Splitting and merging ---------- */

export const isPrivate = (forumId: number) => !!db.value("SELECT private_topics FROM nodes WHERE id = ?", forumId);
/** Whether others than the author and the team could read a private topic at its new place. `to` is a forum or a topic. */
export const reveals = (from: Row, to: Row) => isPrivate(from.forum_id) && !(isPrivate(to.forum_id) && (to.user_id === undefined || to.user_id === from.user_id));
export const REVEALS = "This topic is private. At the new place, others can read it. Tick the box if you really want that.";

/** Posts are always shown in the order they were written, so the oldest one is the first of its topic. */
function refreshFirst(id: number) {
  const t = db.get("SELECT * FROM topics WHERE id = ?", id)!;
  const p = db.get("SELECT id, user_id, created_at FROM posts WHERE topic_id = ? AND deleted_at IS NULL ORDER BY id LIMIT 1", id);
  if (!p || p.id === t.first_post_id) return;
  if (t.first_post_id) S.change(t.first_post_id, { title: "" });
  S.change(p.id, { title: t.title });
  // A private topic stays with its author, or they would lose sight of it
  db.run("UPDATE topics SET first_post_id = ?, user_id = ?, created_at = ? WHERE id = ?", p.id, isPrivate(t.forum_id) ? t.user_id : p.user_id, p.created_at, id);
}

/** Before posts go to another topic: whoever has read that one further, but not yet these posts, goes back to the first of them. They should rather see a post twice than miss one. */
function unreadAt(to: number, from: number, posts: string) {
  db.run(`INSERT INTO topic_reads (user_id, topic_id, last_post_id) SELECT x.user_id, x.topic_id, x.first_new - 1 FROM (
      SELECT r.user_id, r.topic_id, r.last_post_id, (SELECT MIN(p.id) FROM posts p WHERE p.topic_id = ?2 AND p.deleted_at IS NULL AND p.user_id <> r.user_id AND p.id > u.read_all_id AND p.id > COALESCE(o.last_post_id, 0) AND ${posts}) first_new
      FROM topic_reads r JOIN users u ON u.id = r.user_id LEFT JOIN topic_reads o ON o.user_id = r.user_id AND o.topic_id = ?2 WHERE r.topic_id = ?1) x
    WHERE x.first_new <= x.last_post_id ON CONFLICT (user_id, topic_id) DO UPDATE SET last_post_id = excluded.last_post_id`, to, from);
}

/** Moves posts to another topic, or to a new one with this title. The first post always stays. */
export function movePosts(from: Row, ids: number[], to: Row | { title: string; forumId: number }): number {
  const chosen = db.all(`SELECT id, user_id, created_at FROM posts WHERE topic_id = ? AND deleted_at IS NULL AND id <> ? AND id IN ${idList(ids)} ORDER BY id`, from.id, from.first_post_id);
  if (!chosen.length) return 0;
  return db.tx(() => {
    let target: number, forumId: number;
    if ("forumId" in to) {
      const p = chosen[0];
      forumId = to.forumId;
      target = db.run("INSERT INTO topics (forum_id, user_id, title, created_at, last_post_at, last_user_id) VALUES (?, ?, ?, ?, ?, ?)", forumId, isPrivate(from.forum_id) && isPrivate(forumId) ? from.user_id : p.user_id, to.title, p.created_at, p.created_at, p.user_id).id;
      // Whoever followed or read the old topic does the same with the new one.
      db.run("INSERT INTO follows (user_id, topic_id) SELECT user_id, ? FROM follows WHERE topic_id = ?", target, from.id);
      copyStops(from.id, target);
      db.run("INSERT INTO topic_reads (user_id, topic_id, last_post_id) SELECT user_id, ?, last_post_id FROM topic_reads WHERE topic_id = ?", target, from.id);
    } else { target = to.id; forumId = to.forum_id; }
    const list = idList(chosen.map((p) => p.id));
    if (!("forumId" in to)) unreadAt(target, from.id, `p.id IN ${list}`);
    db.run(`UPDATE posts SET topic_id = ? WHERE id IN ${list}`, target);
    db.run(`UPDATE topics SET solution_id = NULL WHERE id = ? AND solution_id IN ${list}`, from.id);
    refreshFirst(target);
    refreshTopic(from.id); refreshTopic(target); refreshForum(from.forum_id); refreshForum(forumId);
    return target;
  });
}

/** Everything from one topic goes into another one. The old address leads to the new place. */
export function mergeTopics(from: Row, to: Row) {
  db.tx(() => {
    unreadAt(to.id, from.id, "1 = 1");
    db.run("UPDATE posts SET topic_id = ? WHERE topic_id = ?", to.id, from.id);
    S.change(from.first_post_id, { title: "" });
    db.run("INSERT OR IGNORE INTO follows (user_id, topic_id) SELECT user_id, ? FROM follows WHERE topic_id = ?", to.id, from.id);
    copyStops(from.id, to.id); moveNotes(from.id, to.id);
    for (const t of ["follows", "topic_reads"]) db.run(`DELETE FROM ${t} WHERE topic_id = ?`, from.id);
    if (db.get("SELECT 1 FROM polls WHERE topic_id = ?", from.id) && !db.get("SELECT 1 FROM polls WHERE topic_id = ?", to.id)) {
      db.run("INSERT INTO polls (topic_id, question, multi, closes_at, most, change, names, later) SELECT ?, question, multi, closes_at, most, change, names, later FROM polls WHERE topic_id = ?", to.id, from.id);
      db.run("UPDATE poll_options SET topic_id = ? WHERE topic_id = ?", to.id, from.id);
      db.run("DELETE FROM polls WHERE topic_id = ?", from.id);
    }
    db.run("INSERT OR IGNORE INTO topic_votes SELECT ?, user_id, created_at FROM topic_votes WHERE topic_id = ?", to.id, from.id);
    setLabels(to.id, [...labelsOf(to.id), ...labelsOf(from.id)].map((l) => l.id));
    for (const t of ["topic_votes", "topic_labels"]) db.run(`DELETE FROM ${t} WHERE topic_id = ?`, from.id);
    countVotes(to.id);
    if (!to.solution_id && from.solution_id) db.run("UPDATE topics SET solution_id = ? WHERE id = ?", from.solution_id, to.id);
    db.run("UPDATE topics SET support_topic_id = ? WHERE support_topic_id = ? AND id <> ?", to.id, from.id, to.id);
    if (from.support_topic_id && from.support_topic_id !== to.id) db.run("UPDATE topics SET support_topic_id = COALESCE(support_topic_id, ?) WHERE id = ?", from.support_topic_id, to.id);
    db.run("UPDATE topics SET merged_into = ? WHERE merged_into = ?", to.id, from.id);
    db.run("UPDATE topics SET merged_into = ?, deleted_at = ?, pending = 0, pinned = 0, lock_by = NULL, first_post_id = NULL, solution_id = NULL, reply_count = 0, view_count = 0 WHERE id = ?", to.id, Date.now(), from.id);
    db.run("UPDATE topics SET view_count = view_count + ? WHERE id = ?", from.view_count, to.id);
    refreshFirst(to.id); refreshTopic(to.id); refreshForum(from.forum_id); refreshForum(to.forum_id);
    if (isPrivate(to.forum_id) && !isPrivate(from.forum_id)) forgetTitles([from.id]);
    emit("topic.merged", { topicId: from.id, into: to.id });
  });
}

export function moveTopic(topic: Row, forumId: number) {
  db.tx(() => {
    db.run("UPDATE topics SET forum_id = ? WHERE id = ?", forumId, topic.id);
    setExtras(topic.id, { summary: topic.summary }); // fields of the old place are no longer shown, so the search forgets them, too
    refreshForum(topic.forum_id); refreshForum(forumId);
    if (isPrivate(forumId) && !isPrivate(topic.forum_id)) forgetTitles([topic.id]);
    if (forumId !== topic.forum_id) emit("topic.moved", { topicId: topic.id, from: topic.forum_id, to: forumId });
  });
}
/** Links to public topics show their title in other posts. When topics become private, only the address stays. */
export function forgetTitles(topicIds: number[]) {
  const known = new Set(topicIds), post = (id: string) => db.value("SELECT topic_id FROM posts WHERE id = ?", Number(id));
  const about = S.sqlFor({ any: true, not: [], all: [topicIds.length === 1 ? ["topic", String(Math.trunc(topicIds[0]))] : ["topic"], ["post"]].map((words) => ({ words, start: false })) });
  for (const p of db.all(`SELECT p.id, p.body FROM post_search s JOIN posts p ON p.id = s.post_id WHERE ${about.where} AND p.body LIKE ?`, ...about.whereValues, `%${config.siteUrl}/%`)) {
    if ([...String(p.body).matchAll(/\/(topic|post)\/(\d{1,15})/g)].some((m) => known.has(m[1] === "topic" ? Number(m[2]) : post(m[2])))) renderAgain(p.id);
  }
}

export function react(post: Row, userId: number, type: string) {
  forgetXp(post.user_id);
  db.tx(() => {
    const old = db.get("SELECT type FROM reactions WHERE post_id = ? AND user_id = ?", post.id, userId);
    db.run("DELETE FROM reactions WHERE post_id = ? AND user_id = ?", post.id, userId);
    emit("post.reacted", { topicId: post.topic_id, postId: post.id, userId, type: old?.type === type ? "" : type });
    if (old?.type === type) return; // a second click takes it back
    db.run("INSERT INTO reactions VALUES (?, ?, ?, ?)", post.id, userId, type, Date.now());
    const told = db.get("SELECT 1 FROM notifications WHERE user_id = ? AND actor_id = ? AND type = 'reaction' AND post_id = ?", post.user_id, userId, post.id);
    if (!told) notify(post.user_id, userId, "reaction", post.id);
  });
}
export function setSolution(topic: Row, post: Row, byId: number) {
  db.tx(() => {
    const clear = topic.solution_id === post.id;
    forgetXp(post.user_id);
    if (topic.solution_id) forgetXp(db.value("SELECT user_id FROM posts WHERE id = ?", topic.solution_id));
    db.run("UPDATE topics SET solution_id = ? WHERE id = ?", clear ? null : post.id, topic.id);
    if (clear) return;
    notify(post.user_id, byId, "solution", post.id);
    // Another solution later is no news for them
    notifyAll(db.all("SELECT user_id FROM follows f WHERE topic_id = ?1 AND user_id <> ?2 AND NOT EXISTS (SELECT 1 FROM notifications n JOIN posts p ON p.id = n.post_id WHERE n.user_id = f.user_id AND n.type = 'solved' AND p.topic_id = ?1)", topic.id, post.user_id).map((f) => Number(f.user_id)), byId, "solved", topic.id, post.id);
    emit("topic.solved", { topicId: topic.id, postId: post.id });
  });
}

export function follow(userId: number, topicId: number, on: boolean) {
  db.run(on ? "INSERT OR IGNORE INTO follows (user_id, topic_id) VALUES (?, ?)" : "DELETE FROM follows WHERE user_id = ? AND topic_id = ?", userId, topicId);
}
/** The same for pages that aren't in the order of time: read up to the first post that was not on the page. */
export function markSeen(user: Row, topicId: number, ids: number[]) {
  const read = Math.max(user.read_all_id, db.value("SELECT last_post_id FROM topic_reads WHERE user_id = ? AND topic_id = ?", user.id, topicId) ?? 0);
  const next = db.value(`SELECT MIN(id) FROM posts WHERE topic_id = ? AND id > ? AND deleted_at IS NULL AND id NOT IN ${idList(ids)}`, topicId, read);
  markRead(user.id, topicId, next ? next - 1 : db.value("SELECT last_post_id FROM topics WHERE id = ?", topicId));
  db.run(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND post_id IN ${idList(ids)}`, Date.now(), user.id);
}
export function markRead(userId: number, topicId: number, postId: number) {
  db.run(
    `INSERT INTO topic_reads (user_id, topic_id, last_post_id) VALUES (?, ?, ?) ON CONFLICT (user_id, topic_id)
     DO UPDATE SET last_post_id = GREATEST(topic_reads.last_post_id, excluded.last_post_id)`, userId, topicId, postId);
  db.run(
    `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND post_id <= ?
     AND post_id IN (SELECT id FROM posts WHERE topic_id = ?)`, Date.now(), userId, postId, topicId);
}
export function logAction(userId: number, action: string, target: string, link = "", forumId: number | null = null) {
  db.run("INSERT INTO mod_log (user_id, forum_id, action, target, link, created_at) VALUES (?, ?, ?, ?, ?, ?)", userId, forumId, action, target, link, Date.now());
}
/** Some providers take a key as the name of the user, and the answer keeps programs out. */
const SECRET = /key$|secret|token|^smtpUser$|^signupAnswer$/i;
/** Saves what somebody changed in the administration. The log gets the old and the new value, or only the name of what is secret or long. */
export function changeSettings(byId: number, values: Record<string, string>, link: string, action = "Settings changed") {
  const old = settings() as Record<string, string>, long = (v = "") => v.length > 100 || v.includes("\n");
  db.tx(() => {
    saveSettings(values);
    for (const [k, v] of Object.entries(values)) if (v !== (old[k] ?? "")) logAction(byId, action, tr(LABELS[k as keyof typeof LABELS] ?? k) + (SECRET.test(k) || long(old[k]) || long(v) ? "" : `: ${old[k] || "–"} → ${v || "–"}`), link);
  });
}

/* ---------- Reading ---------- */

/** Topic list with author, last reply and the number of posts new to this member. */
export function topicList(a: Access, where: string, order: string, limit: number, offset = 0, values: (string | number)[] = []): Row[] {
  const uid = Number(a.user?.id ?? 0);
  const readAll = a.user ? Number(a.user.read_all_id) : Number.MAX_SAFE_INTEGER;
  const list = db.all(
    `SELECT t.*, u.username, u.avatar_at, lu.username last_username, lu.avatar_at last_avatar_at, n.title forum_title, n.icon forum_icon, n.voting, n.kind,
       (SELECT COUNT(*) FROM posts p WHERE p.topic_id = t.id AND p.deleted_at IS NULL
          AND p.id > GREATEST(${readAll}, COALESCE(r.last_post_id, 0))) new_count
     FROM topics t JOIN users u ON u.id = t.user_id JOIN users lu ON lu.id = t.last_user_id JOIN nodes n ON n.id = t.forum_id
     LEFT JOIN topic_reads r ON r.topic_id = t.id AND r.user_id = ${uid}
     WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, ...values, limit, offset);
  const labels = Map.groupBy(list.length ? db.all(`SELECT x.topic_id, l.name, l.color FROM topic_labels x JOIN labels l ON l.id = x.label_id WHERE x.topic_id IN ${idList(list.map((t) => t.id))} ORDER BY l.name`) : [], (l) => l.topic_id);
  for (const t of list) t.labels = labels.get(t.id) ?? [];
  // Where the reader has replied, their own picture stands next to the one who started
  const mine = new Set(uid && list.length ? db.all(`SELECT DISTINCT topic_id FROM posts WHERE topic_id IN ${idList(list.map((t) => t.id))} AND user_id = ? AND deleted_at IS NULL`, uid).map((p) => p.topic_id) : []);
  for (const t of list) if (t.user_id !== uid && mine.has(t.id)) t.me = { id: uid, username: a.user!.username, avatar_at: a.user!.avatar_at };
  return list;
}
export const visibleTopics = (a: Access) => `t.deleted_at IS NULL AND ${a.topics}`;
const ORDER: Record<string, string> = { active: "t.last_post_id DESC", new: "t.id DESC", votes: "t.vote_count DESC, t.id DESC" };
/** For lists that other programs and extensions ask for: active, new or votes. */
export const topicOrder = (sort = "") => Object.hasOwn(ORDER, sort) ? ORDER[sort] : ORDER.active;
/** The same without what a member has muted. */
export const wantedTopics = (a: Access) => visibleTopics(a) + notMuted(a.user?.id ?? 0);
export const UNREAD = "t.last_post_id > (SELECT read_all_id FROM users WHERE id = :u) AND NOT EXISTS (SELECT 1 FROM topic_reads r WHERE r.user_id = :u AND r.topic_id = t.id AND r.last_post_id >= t.last_post_id)";
export const unreadWhere = (userId: number) => UNREAD.replaceAll(":u", String(Number(userId)));

/** IDs of forums with unread topics. */
export function unreadForums(a: Access): Set<number> {
  if (!a.user) return new Set();
  const forums = a.forums(), where = `${wantedTopics(a)} AND ${unreadWhere(a.user.id)}`;
  // Each forum stops at its first one, which its index finds at once
  return new Set(!forums.length ? [] : db.all(forums.map((id) => `(SELECT t.forum_id FROM topics t INDEXED BY topics_unread WHERE t.forum_id = ${Number(id)} AND ${where} LIMIT 1)`).join(" UNION ALL ")).map((t) => t.forum_id as number));
}

/** What a search looks for. Everything is optional, but without words or an author it finds nothing. */
export interface Find {
  q?: string; forum?: number; author?: string; label?: number;
  /** Days as 2026-12-24, both included. */
  from?: string; to?: string;
  state?: string; within?: string; sort?: string;
}
export const SEARCH_SORT = ["best", "new", "old", "replies"], SEARCH_STATE = ["solved", "unsolved"], SEARCH_WITHIN = ["titles", "topics"];

const day = (s: string | undefined, plus: number): number | undefined => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s ?? "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3] + plus).getTime() : undefined;
};
/** A forum and all forums below it. */
function withChildren(a: Access, id: number): number[] {
  const below = (n: number): boolean => { for (let x = a.nodes.get(n), i = 0; x && i < 20; x = a.nodes.get(x.parent_id), i++) if (x.id === id) return true; return false; };
  return a.forums().filter(below);
}

/** Only so many matches are sorted and counted, the newest first. Without a limit, a very common word would stop the forum for seconds. */
const ENOUGH = 10_000;

export function search(a: Access, f: Find, limit: number, offset: number): { total: number; more: boolean; hits: Row[] } {
  const none = { total: 0, more: false, hits: [] };
  const match = S.matchFor(f.q ?? "", f.within === "titles"), words = match && S.sqlFor(match), author = f.author?.trim() ? lookupUser(f.author.trim())?.id ?? 0 : undefined;
  if (author === 0 || (!match && author === undefined)) return none;
  const where = ["p.deleted_at IS NULL", "t.deleted_at IS NULL", a.topics, ...(f.forum ? [`+t.forum_id IN ${idList(withChildren(a, f.forum))}`] : [])], values: (string | number)[] = [];
  const add = (sql: string, ...v: (string | number)[]) => { where.push(sql); values.push(...v); };
  if (words) add(words.where, ...words.whereValues);
  if (author) add("p.user_id = ?", author);
  const from = day(f.from, 0), to = day(f.to, 1);
  if (from !== undefined) add("p.created_at >= ?", from);
  if (to !== undefined) add("p.created_at < ?", to);
  if (f.label) add("EXISTS (SELECT 1 FROM topic_labels x WHERE x.topic_id = t.id AND x.label_id = ?)", f.label);
  if (f.state === "solved") add("t.solution_id IS NOT NULL"); else if (f.state === "unsolved") add("t.solution_id IS NULL");
  if (f.within) add("p.id = t.first_post_id");
  const tables = `${words ? "post_search s JOIN posts p ON p.id = s.post_id" : "posts p"} JOIN topics t ON t.id = p.topic_id`;
  const sort = f.sort === "old" || f.sort === "replies" || f.sort === "new" ? f.sort : match ? "best" : "new", id = words ? "s.post_id" : "p.id";
  const key = sort === "best" ? `-${words!.score}` : sort === "replies" ? "-t.reply_count" : "0";
  const found = db.all(`SELECT id, COUNT(*) OVER () n FROM (SELECT ${id} id, ${key} k FROM ${tables} WHERE ${where.join(" AND ")} ORDER BY ${id} ${sort === "old" ? "" : "DESC"} LIMIT ${ENOUGH + 1}) x
    ORDER BY k, id ${sort === "old" ? "" : "DESC"} LIMIT ? OFFSET ?`, ...(sort === "best" ? words!.scoreValues : []), ...values, limit, offset);
  if (!found.length) return none;
  const ids = found.map((r) => r.id as number);
  const rows = new Map(db.all(
    `SELECT p.id, p.created_at, t.title, t.forum_id, t.reply_count, t.solution_id, (SELECT username FROM users WHERE id = p.user_id) username, s.body
     FROM posts p JOIN topics t ON t.id = p.topic_id JOIN post_search s ON s.post_id = p.id WHERE p.id IN ${idList(ids)}`).map((r) => [r.id, { ...r, snippet: S.excerpt(readable(r.body), match) }]));
  return { total: Math.min(found[0].n, ENOUGH), more: found[0].n > ENOUGH, hits: ids.map((id) => rows.get(id)!).filter(Boolean) };
}

/** Topics about the same thing, judged by the words of a title. */
export function similar(a: Access, title: string, limit = 5, not = 0): Row[] {
  const terms = [...new Set(S.wordsOf(title).filter((w) => w.length > 2))].filter((w) => !COMMON.has(w)).slice(0, 10);
  if (!terms.length) return [];
  const words = S.sqlFor({ any: true, titles: true, not: [], all: terms.map((t) => ({ words: [t], start: true })) });
  return db.all(
    `SELECT * FROM (SELECT t.id, t.title, t.solution_id, t.reply_count, ${words.score} score FROM post_search s JOIN posts p ON p.id = s.post_id JOIN topics t ON t.id = p.topic_id AND t.first_post_id = p.id
     WHERE ${words.where} AND ${visibleTopics(a)} AND t.id <> ? ORDER BY s.post_id DESC LIMIT ${ENOUGH}) x ORDER BY score DESC, id DESC LIMIT ?`, ...words.scoreValues, ...words.whereValues, not, limit);
}
/** Words that say nothing about the subject, without accents. */
const COMMON = new Set(("the and for with from this that what which when where how why who are was were has have had does did can could should would not but you your about into after any anyone help need please question problem "
  + "der die das den dem des ein eine einen einem einer eines und oder aber mit ohne fur von vom zum zur bei beim auf aus nach uber unter ist sind war wird werden hat habe haben kann konnen soll muss nicht kein keine wie was wer wann warum wieso welche welcher welches ich mein meine man sich auch noch nur wenn dass als hilfe frage problem bitte").split(" "));

const FITTING = 30, KEPT = 2000, fitting = new Map<string, { title: string; until: number; ids: number[] }>();
/**
 * Topics that fit one somebody is reading. Which ones fit is kept for ten minutes, because every call of a topic asks for it.
 * Whether this visitor may and wants to see them is asked every time.
 */
export function similarTo(a: Access, topic: Row, count: number): Row[] {
  const key = `${topic.id} ${a.topics}`, now = Date.now();
  let known = fitting.get(key);
  if (!known || known.title !== topic.title || known.until < now) {
    known = { title: topic.title, until: now + 10 * 60_000, ids: similar(a, topic.title, FITTING, topic.id).map((t) => Number(t.id)) };
    fitting.delete(key); fitting.set(key, known);
    if (fitting.size > KEPT) fitting.delete(fitting.keys().next().value!);
  }
  if (!known.ids.length) return [];
  const may = new Set(db.all(`SELECT t.id FROM topics t WHERE t.id IN ${idList(known.ids)} AND ${wantedTopics(a)}`).map((t) => Number(t.id)));
  const ids = known.ids.filter((id) => may.has(id)).slice(0, count);
  return ids.length ? topicList(a, `t.id IN ${idList(ids)}`, "t.id", count).sort((x, y) => ids.indexOf(Number(x.id)) - ids.indexOf(Number(y.id))) : [];
}

/* ---------- Private messages ---------- */

export function startConversation(fromId: number, toIds: number[], title: string, body: string): number {
  title = filterText(title);
  return db.tx(() => {
    const { id } = db.run("INSERT INTO conversations (title) VALUES (?)", title);
    for (const u of new Set([fromId, ...toIds])) db.run("INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)", id, u);
    addMessage(id, fromId, body);
    return id;
  });
}
export function addMessage(conversationId: number, userId: number, body: string): number {
  return db.tx(() => {
    body = filterText(body);
    const r = render(body);
    const id = arrive(conversationId, userId, db.run("INSERT INTO messages (conversation_id, user_id, html, body, words, created_at) VALUES (?, ?, ?, ?, ?, ?)", conversationId, userId, r.html, body, S.lineFor(textOf(r.html)), Date.now()).id, r.files);
    for (const f of afterMessage) f(conversationId, userId, body, r.html);
    return id;
  });
}
/** Gets every message members write, for the bot. Nothing else may use it: messages are private. */
export const afterMessage: ((conversationId: number, userId: number, body: string, html: string) => void)[] = [];
/** Whatever is new in a conversation: tells the others and counts as read for its author. */
export function arrive(conversationId: number, userId: number, id: number, keys: string[] = []): number {
  for (const m of db.all("SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?", conversationId, userId)) tellUser(m.user_id, place(m.user_id, "message")?.push);
  files.bind("message_id", id, keys, userId);
  db.run("UPDATE conversations SET last_message_id = ? WHERE id = ?", id, conversationId);
  db.run("UPDATE conversation_members SET last_read_id = ? WHERE conversation_id = ? AND user_id = ?", id, conversationId, userId);
  return id;
}
/** Whoever leaves gets no more messages from there. What they wrote stays, and the last one to go takes the conversation along. */
export function leaveConversation(id: number, userId: number) {
  const left = () => { db.run("INSERT INTO conversation_left VALUES (?, ?, ?) ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = excluded.left_at", id, userId, Date.now()); };
  db.tx(() => {
    db.run("DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?", id, userId);
    db.run("DELETE FROM drafts WHERE user_id = ? AND key = ?", userId, `message-${id}`);
    if (db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ?", id)) return left();
    // Not while the team still has to look at one of the messages
    if (!db.get("SELECT 1 FROM other_reports r JOIN messages m ON m.id = r.ref WHERE r.kind = 'message' AND r.handled_at IS NULL AND m.conversation_id = ?", id)) eraseConversation(id);
    else left();
  });
}
export function eraseConversation(id: number) {
  const used = db.all("SELECT DISTINCT f.* FROM files f JOIN file_uses u ON u.file_id = f.id JOIN messages m ON m.id = u.message_id WHERE m.conversation_id = ?", id);
  db.run("DELETE FROM other_reports WHERE kind = 'message' AND ref IN (SELECT id FROM messages WHERE conversation_id = ?)", id);
  for (const t of ["conversation_members", "conversation_left", "messages"]) db.run(`DELETE FROM ${t} WHERE conversation_id = ?`, id);
  db.run("DELETE FROM conversations WHERE id = ?", id);
  for (const f of used) if (!files.isUsed(f)) files.remove(f);
}
/** Conversations nobody is part of any more, once their reports are closed. */
export function forgetConversations() {
  for (const c of db.all("SELECT id FROM conversations c WHERE NOT EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id) AND NOT EXISTS (SELECT 1 FROM other_reports r JOIN messages m ON m.id = r.ref WHERE r.kind = 'message' AND r.handled_at IS NULL AND m.conversation_id = c.id) LIMIT 200")) db.tx(() => eraseConversation(c.id));
}
/** A message to many members fills up nobody's list: the sender sees a copy as soon as somebody answers. Needs c and m. */
export const LISTED = "(c.mailing_id IS NULL OR EXISTS (SELECT 1 FROM messages z WHERE z.conversation_id = c.id AND z.user_id <> m.user_id))";
export const unreadConversations = (userId: number): number =>
  db.value("SELECT COUNT(*) FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE m.user_id = ? AND c.last_message_id > m.last_read_id", userId);

/* ---------- Polls ---------- */

export function checkPoll(p: PollInput): string {
  if (!p.question) return "Give the poll a question.";
  if (p.options.length < 2 || p.options.length > 12) return "A poll needs 2 to 12 different answers.";
  if (p.multi && p.most && (p.most < 2 || p.most > p.options.length)) return "Allow at least 2 answers, and not more than there are.";
  return "";
}
export interface Poll { question: string; multi: boolean; most: number; change: boolean; names: boolean; later: boolean; closesAt: number | null; closed: boolean; voters: number; mine: Set<number>; options: Row[] }
export function poll(topicId: number, userId = 0): Poll | undefined {
  const p = db.get("SELECT * FROM polls WHERE topic_id = ?", topicId);
  if (!p) return undefined;
  const votes = db.all("SELECT v.* FROM poll_votes v JOIN poll_options o ON o.id = v.option_id WHERE o.topic_id = ?", topicId);
  return {
    question: p.question, multi: !!p.multi, most: p.multi ? p.most : 1, change: !!p.change, names: !!p.names, later: !!p.later, closesAt: p.closes_at, closed: !!p.closes_at && p.closes_at < Date.now(),
    voters: new Set(votes.map((v) => v.user_id)).size,
    mine: new Set(votes.filter((v) => v.user_id === userId).map((v) => v.option_id)),
    options: db.all("SELECT * FROM poll_options WHERE topic_id = ? ORDER BY id", topicId).map((o) => ({ ...o, votes: votes.filter((v) => v.option_id === o.id).length })),
  };
}
/** Who voted for what. Only for polls that say so before anybody votes. */
export const voters = (topicId: number) => db.all("SELECT v.option_id, u.id, u.username FROM poll_votes v JOIN poll_options o ON o.id = v.option_id JOIN polls p ON p.topic_id = o.topic_id AND p.names = 1 JOIN users u ON u.id = v.user_id WHERE o.topic_id = ? ORDER BY u.username_key", topicId);
/** Returns an error message or an empty string. A vote can only be changed where the poll allows it. */
export function vote(topicId: number, userId: number, optionIds: number[]): string {
  return db.tx(() => {
    const p = poll(topicId, userId);
    if (!p) return "This poll doesn't exist.";
    if (p.closed) return "This poll has ended.";
    if (p.mine.size && !p.change) return "You have already voted.";
    const valid = [...new Set(optionIds)].filter((id) => p.options.some((o) => o.id === id));
    if (!valid.length || (!p.multi && valid.length > 1)) return p.multi ? "Choose at least one answer." : "Choose one answer.";
    if (p.most && valid.length > p.most) return tr`Choose at most ${plural(p.most, "answer", "answers")}.`;
    for (const o of p.options) db.run("DELETE FROM poll_votes WHERE option_id = ? AND user_id = ?", o.id, userId);
    for (const id of valid) db.run("INSERT INTO poll_votes VALUES (?, ?)", id, userId);
    return "";
  });
}

/* ---------- Labels, votes, highlights ---------- */

export const labels = () => db.all("SELECT * FROM labels ORDER BY name");
export const labelsOf = (topicId: number) => db.all("SELECT l.* FROM topic_labels x JOIN labels l ON l.id = x.label_id WHERE x.topic_id = ? ORDER BY l.name", topicId);
export function setLabels(topicId: number, ids: number[]) {
  const known = new Set(labels().map((l) => l.id));
  db.run("DELETE FROM topic_labels WHERE topic_id = ?", topicId);
  for (const id of [...new Set(ids)].filter((i) => known.has(i)).slice(0, MAX_LABELS)) db.run("INSERT INTO topic_labels VALUES (?, ?)", topicId, id);
}

const countVotes = (id: number) => db.run("UPDATE topics SET vote_count = (SELECT COUNT(*) FROM topic_votes WHERE topic_id = topics.id) WHERE id = ?", id);
export const hasVoted = (userId: number, topicId: number) => !!db.get("SELECT 1 FROM topic_votes WHERE user_id = ? AND topic_id = ?", userId, topicId);
export function voteTopic(userId: number, topicId: number, on: boolean) {
  db.tx(() => {
    if (on) db.run("INSERT OR IGNORE INTO topic_votes VALUES (?, ?, ?)", topicId, userId, Date.now());
    else db.run("DELETE FROM topic_votes WHERE topic_id = ? AND user_id = ?", topicId, userId);
    countVotes(topicId);
  });
}

const countPostVotes = (where: string, id: number) => db.run(`UPDATE posts SET vote_count = (SELECT COUNT(*) FROM post_votes v WHERE v.post_id = posts.id) WHERE ${where}`, id);
export function votePost(userId: number, postId: number, on: boolean) {
  db.tx(() => {
    if (on) db.run("INSERT OR IGNORE INTO post_votes VALUES (?, ?, ?)", postId, userId, Date.now());
    else db.run("DELETE FROM post_votes WHERE post_id = ? AND user_id = ?", postId, userId);
    countPostVotes("id = ?", postId);
  });
}
/** For deleted accounts. */
export function forgetVotes(userId: number) {
  const posts = db.all("SELECT post_id id FROM post_votes WHERE user_id = ?", userId);
  db.run("DELETE FROM post_votes WHERE user_id = ?", userId);
  for (const p of posts) countPostVotes("id = ?", p.id);
}
/** The question, the marked solution, then the answers with the most votes. Needs the post `p` and the row of the topic. */
export const bestOrder = (t: Row) => `(p.id = ${Number(t.first_post_id) || 0}) DESC, (p.id = ${Number(t.solution_id) || 0}) DESC, p.vote_count DESC, p.id`;

/** What moved people lately. The formula is public: people who wrote, plus people who reacted. */
export function highlights(a: Access, days: number, limit: number): Row[] {
  const since = Math.trunc(Date.now() - days * 86400_000);
  const top = db.all(
    `SELECT topic_id id, COUNT(DISTINCT who) n FROM (
       SELECT p.topic_id, p.user_id who FROM posts p WHERE p.created_at > ${since} AND p.deleted_at IS NULL
       UNION ALL SELECT p.topic_id, -r.user_id FROM reactions r JOIN posts p ON p.id = r.post_id WHERE r.created_at > ${since} AND p.deleted_at IS NULL) x
     WHERE topic_id IN (SELECT t.id FROM topics t WHERE ${wantedTopics(a)} AND t.last_post_at > ${since}) GROUP BY topic_id HAVING COUNT(DISTINCT who) > 1 ORDER BY n DESC, topic_id DESC LIMIT ?`, limit);
  const list = new Map(topicList(a, `t.id IN ${idList(top.map((t) => t.id))}`, "t.id", limit).map((t) => [t.id, t]));
  return top.map((t) => list.get(t.id)!);
}
/** Where most is going on right now. Everyone who wrote or reacted counts once per topic, with the last thing they did: the fresher, the more. Topics of a single person don't trend. */
export function trending(a: Access, where: string, days: number, limit: number): Row[] {
  const since = Math.trunc(Date.now() - days * 86400_000);
  const top = db.all(
    `SELECT id, COUNT(*) people FROM (
       SELECT id, who, MAX(at) last FROM (
         SELECT p.topic_id id, p.user_id who, p.created_at at FROM posts p WHERE p.created_at > ${since} AND p.deleted_at IS NULL AND p.pending = 0
         UNION ALL SELECT p.topic_id, r.user_id, r.created_at FROM reactions r JOIN posts p ON p.id = r.post_id WHERE r.created_at > ${since} AND p.deleted_at IS NULL AND p.pending = 0) x
       GROUP BY id, who) y
     WHERE id IN (SELECT t.id FROM topics t WHERE ${where}) GROUP BY id HAVING COUNT(*) > 1 ORDER BY SUM(last - ${since}) DESC, id DESC LIMIT ?`, limit);
  const list = new Map(topicList(a, `t.id IN ${idList(top.map((t) => t.id))}`, "t.id", limit).map((t) => [t.id, t]));
  return top.map((t) => ({ ...list.get(t.id)!, people: Number(t.people) }));
}
/** Nobody has replied, apart from the bot. */
export const ALONE = "(t.reply_count = 0 OR t.reply_count = t.bot_replies)";
/** First topics of new members that nobody has answered. */
export const lonely = (a: Access): Row[] => topicList(a, `${visibleTopics(a)} AND +t.forum_id IN ${idList(a.moderated)} AND ${FORUMS_ONLY} AND ${ALONE} AND t.locked = 0
  AND t.created_at BETWEEN ${Date.now() - 14 * 86400_000} AND ${Date.now() - 12 * 3600_000}
  AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.user_id = t.user_id AND p.id < t.first_post_id)
  AND NOT EXISTS (SELECT 1 FROM groups g WHERE g.id = u.group_id AND g.is_staff = 1)`, "t.id", 20);
