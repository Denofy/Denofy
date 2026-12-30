/** Decisions about members and their posts. Every one has a reason, reaches the member and can be objected to. */
import { inLanguage, tr } from "./i18n.ts";
import { Access, idList } from "./access.ts";
import { waitingCount } from "./cases.ts";
import { alert } from "./community.ts";
import { isBanned } from "./auth.ts";
import { db, type Row } from "./db.ts";
import { eraseConversation, hide, logAction, setPostDeleted, setTopicDeleted } from "./forum.ts";
import { emit } from "./hooks.ts";
import { tellUser } from "./live.ts";
import { sendAnswer, sendDecision } from "./mails.ts";
import { wants } from "./notices.ts";
import { openCount } from "./reports.ts";
import { languageOf, settings } from "./settings.ts";
import { REGULAR, trustOf } from "./trust.ts";
import { DAY, longDate, newToken, plural, url } from "./util.ts";

export type Kind = "warning" | "ban" | "post" | "topic" | "reply";
interface NewDecision { userId: number; byId: number; kind: Kind; reason: string; postId?: number | null; topicId?: number | null; points?: number; endsAt?: number | null; parentId?: number | null }

/** Members can object for this long. */
export const OBJECTION_TIME = 183 * DAY;

/** The title only as long as the member may see the topic. */
function stoppedIn(d: Row): string {
  const t = db.get("SELECT * FROM topics WHERE id = ?", d.topic_id), u = db.get("SELECT * FROM users WHERE id = ?", d.user_id), title = t && u && new Access(u).sees(t) ? t.title : "";
  return title ? d.ends_at ? tr`You can't reply in “${title}” until ${longDate(d.ends_at)}` : tr`You can't reply in “${title}” any more` : tr("You can't reply in one topic any more");
}
export const what = (d: Row): string => ({
  warning: tr`You received a warning (${plural(d.points, "point", "points")})`,
  ban: d.ends_at ? tr`Your account is banned until ${longDate(d.ends_at)}` : tr("Your account is permanently banned"),
  post: tr("Your post was removed"), topic: tr("Your topic was removed"), reply: d.kind === "reply" ? stoppedIn(d) : "",
})[d.kind as Kind];

function decide(d: NewDecision): number {
  const reported = d.postId ? db.get("SELECT 1 FROM reports WHERE post_id = ? AND user_id <> ?", d.postId, d.byId) : undefined;
  const token = newToken();
  const { id } = db.run(
    `INSERT INTO decisions (token, user_id, by_id, kind, reason, post_id, topic_id, points, ends_at, parent_id, reported, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    token, d.userId, d.byId, d.kind, d.reason, d.postId ?? null, d.topicId ?? null, d.points ?? 0, d.endsAt ?? null, d.parentId ?? null, reported ? 1 : 0, Date.now());
  const row = db.get("SELECT * FROM decisions WHERE id = ?", id)!;
  const u = db.get("SELECT * FROM users WHERE id = ?", d.userId)!;
  sendDecision(u, row, inLanguage(languageOf(u), () => what(row)));
  tellUser(u.id, wants(u, "push", "decision"));
  return id;
}
const closeReports = (where: string, id: number, byId: number) =>
  db.run(`UPDATE reports SET handled_at = ?, handled_by = ?, outcome = 'removed' WHERE handled_at IS NULL AND ${where}`, Date.now(), byId, id);
const profile = (u: Row) => url("member", u.id, u.username);

/* ---------- Bans and warnings ---------- */

const withdraw = (id: number) => db.run("UPDATE decisions SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE id = ?", Date.now(), id);
/** Takes the place of an earlier ban. Whoever calls this makes sure that a shorter one is meant. */
export function ban(u: Row, byId: number, days: number, reason: string, parentId: number | null = null) {
  db.tx(() => {
    const now = Date.now(), endsAt = days ? now + days * DAY : null, old = db.get("SELECT * FROM users WHERE id = ?", u.id)!;
    if (old.ban_id && isBanned(old)) withdraw(old.ban_id);
    const id = decide({ userId: u.id, byId, kind: "ban", reason, endsAt, parentId });
    db.run("UPDATE users SET banned_at = ?, banned_until = ?, ban_reason = ?, ban_id = ? WHERE id = ?", now, endsAt, reason, id, u.id);
    db.run("DELETE FROM sessions WHERE user_id = ?", u.id);
    logAction(byId, `Member banned: ${days ? plural(days, "day", "days") : "permanently"}`, `${u.username}: ${reason}`, profile(u));
    emit("user.banned", { userId: u.id, byId, until: endsAt });
  });
}
export function unban(u: Row, byId: number) {
  db.tx(() => {
    db.run("UPDATE users SET banned_at = NULL, banned_until = NULL, ban_reason = '', ban_id = NULL WHERE id = ?", u.id);
    if (u.ban_id) withdraw(u.ban_id);
    logAction(byId, "Ban lifted", u.username, profile(u));
    emit("user.unbanned", { userId: u.id, byId });
  });
}

export const warningTypes = () => db.all("SELECT * FROM warning_types ORDER BY points, title");
export const banRules = () => db.all("SELECT * FROM ban_rules ORDER BY points");
export const activePoints = (userId: number): number => db.value(
  "SELECT COALESCE(SUM(points), 0) FROM decisions WHERE user_id = ? AND kind = 'warning' AND withdrawn_at IS NULL AND (ends_at IS NULL OR ends_at > ?)", userId, Date.now());

/** Warns a member and bans automatically once a rule is reached. Returns true if that happened. */
export function warn(u: Row, byId: number, type: Row, reason: string, postId: number | null): boolean {
  return db.tx(() => {
    const before = activePoints(u.id);
    const id = decide({ userId: u.id, byId, kind: "warning", reason, postId, points: type.points, endsAt: type.days ? Date.now() + type.days * DAY : null });
    logAction(byId, `Warning: ${type.title}`, `${u.username}: ${reason} (+${type.points})`, profile(u));
    const total = before + type.points;
    const rule = banRules().filter((r) => r.points > before && r.points <= total).at(-1);
    if (!rule) return false;
    const now = db.get("SELECT * FROM users WHERE id = ?", u.id)!;
    const until = rule.days ? Date.now() + rule.days * DAY : Infinity;
    if (isBanned(now) && (now.banned_until ?? Infinity) >= until) return false; // the existing ban is longer
    ban(u, byId, rule.days, tr`Reached ${plural(total, "warning point", "warning points")}. This ban follows automatically from the forum's rules.`, id);
    return true;
  });
}

/** Lifts the ban that followed from this warning. */
function liftBanOf(d: Row, byId: number) {
  const u = db.get("SELECT * FROM users WHERE id = ?", d.user_id)!;
  if (u.ban_id && db.get("SELECT 1 FROM decisions WHERE id = ? AND parent_id = ?", u.ban_id, d.id)) unban(u, byId);
}
/** The team takes a warning back by itself. If the member has objected, that is the answer. */
export function withdrawWarning(d: Row, byId: number) {
  const u = db.get("SELECT * FROM users WHERE id = ?", d.user_id)!, text = () => tr`Your warning (${plural(d.points, "point", "points")}) was withdrawn. It no longer counts.`;
  if (d.objected_at && !d.answered_at) return answer(d, byId, true, inLanguage(languageOf(u), text));
  db.tx(() => {
    withdraw(d.id);
    liftBanOf(d, byId);
    logAction(byId, "Warning withdrawn", u.username, profile(u));
    alert(u.id, text, `/decision/${d.id}`, "decision");
  });
}

/* ---------- Stops in one topic ---------- */

export function stopReplies(u: Row, t: Row, byId: number, days: number, reason: string) {
  db.tx(() => {
    const endsAt = days ? Date.now() + days * DAY : null, old = db.value("SELECT decision_id FROM topic_stops WHERE topic_id = ? AND user_id = ?", t.id, u.id);
    if (old) db.run("UPDATE decisions SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE id = ?", Date.now(), old); // the new one replaces it
    const id = decide({ userId: u.id, byId, kind: "reply", reason, topicId: t.id, endsAt });
    db.put("topic_stops", ["topic_id", "user_id"], { topic_id: t.id, user_id: u.id, by_id: byId, decision_id: id, reason, ends_at: endsAt, created_at: Date.now() });
    logAction(byId, "Replies stopped", tr`${u.username} in “${t.title}”: ${reason}`, url("topic", t.id, t.title), t.forum_id);
  });
}
/** Also ends it where posts of the topic went. */
export function allowReplies(s: Row, byId: number) {
  db.tx(() => {
    const t = db.get("SELECT * FROM topics WHERE id = ?", s.topic_id)!, name = db.value("SELECT username FROM users WHERE id = ?", s.user_id);
    db.run("DELETE FROM topic_stops WHERE user_id = ? AND (topic_id = ? OR decision_id = ?)", s.user_id, s.topic_id, s.decision_id);
    db.run("UPDATE decisions SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE id = ?", Date.now(), s.decision_id);
    logAction(byId, "Replies allowed again", tr`${name} in “${t.title}”`, url("topic", t.id, t.title), t.forum_id);
  });
}

/* ---------- Removing posts ---------- */

export function removePost(post: Row, topic: Row, byId: number, reason: string) {
  db.tx(() => {
    setPostDeleted(post, topic, byId, true);
    if (post.user_id === byId) {
      // Nothing is left to decide, but the team can still see what happened
      if (closeReports("post_id = ?", post.id, byId).changes) logAction(byId, "Reported post deleted by its author", topic.title, `/post/${post.id}`, topic.forum_id);
      return;
    }
    decide({ userId: post.user_id, byId, kind: "post", reason, postId: post.id });
    closeReports("post_id = ?", post.id, byId);
    logAction(byId, "Post deleted", `${topic.title}: ${reason}`, `/post/${post.id}`, topic.forum_id);
  });
}
export function removeTopic(topic: Row, byId: number, reason: string) {
  db.tx(() => {
    setTopicDeleted(topic, true, byId);
    if (topic.user_id !== byId) decide({ userId: topic.user_id, byId, kind: "topic", reason, postId: topic.first_post_id, topicId: topic.id });
    closeReports("post_id IN (SELECT id FROM posts WHERE topic_id = ?)", topic.id, byId);
    logAction(byId, "Topic deleted", reason ? `${topic.title}: ${reason}` : topic.title, url("topic", topic.id, topic.title), topic.forum_id);
  });
}
/** After enough reports by regular members a post disappears until a moderator decides. Once kept, it stays. */
export function hideIfReported(post: Row, topic: Row): boolean {
  const needed = Number(settings().hideReports);
  if (!needed || post.deleted_at || topic.deleted_at) return false;
  if (db.get("SELECT 1 FROM users u JOIN groups g ON g.id = u.group_id WHERE u.id = ? AND g.is_staff = 1", post.user_id)) return false;
  if (db.get("SELECT 1 FROM reports WHERE post_id = ? AND outcome = 'kept' AND handled_at > ?", post.id, post.edited_at ?? 0)) return false;
  const by = db.all("SELECT DISTINCT u.* FROM reports r JOIN users u ON u.id = r.user_id WHERE r.post_id = ? AND r.handled_at IS NULL AND u.deleted_at IS NULL", post.id);
  if (by.filter((u) => trustOf(u) >= REGULAR).length < needed) return false;
  hide(post, topic);
  return true;
}
/** The post is fine: shows it again if it was hidden, and closes everything reported about it. */
export function keepPost(post: Row, topic: Row, byId: number, note = "") {
  db.tx(() => {
    if (post.pending === 2) setPostDeleted(post, topic, byId, false);
    if (topic.pending === 2 && post.id === topic.first_post_id) setTopicDeleted(topic, false);
    db.run("UPDATE reports SET handled_at = ?, handled_by = ?, outcome = 'kept', note = ? WHERE post_id = ? AND handled_at IS NULL", Date.now(), byId, note, post.id);
    logAction(byId, "Report closed", topic.title, `/post/${post.id}`, topic.forum_id);
  });
}
/** What a new member wrote may appear. For the first post that is the topic. */
export function approve(post: Row, topic: Row, byId: number) {
  db.tx(() => {
    const whole = topic.pending === 1 && post.id === topic.first_post_id;
    if (whole) setTopicDeleted(topic, false); else setPostDeleted(post, topic, byId, false);
    restored(whole ? "topic" : "post", whole ? topic.id : post.id);
    logAction(byId, whole ? "Topic approved" : "Post approved", topic.title, `/post/${post.id}`, topic.forum_id);
  });
}
/** The first post goes with its topic. */
export const removeAny = (post: Row, topic: Row, byId: number, reason: string) => post.id === topic.first_post_id ? removeTopic(topic, byId, reason) : removePost(post, topic, byId, reason);
/** A restored post means the removal no longer stands. */
export const restored = (kind: "post" | "topic", id: number) =>
  db.run(`UPDATE decisions SET withdrawn_at = COALESCE(withdrawn_at, ?) WHERE kind = ? AND ${kind}_id = ?`, Date.now(), kind, id);

/** Removes everything a spammer left behind and bans them. */
export function removeSpammer(u: Row, byId: number) {
  const reason = "Spam";
  let topics = 0, posts = 0;
  db.tx(() => {
    for (const t of db.all("SELECT * FROM topics WHERE user_id = ? AND (deleted_at IS NULL OR pending > 0) ORDER BY id", u.id)) {
      setTopicDeleted(t, true, byId); topics++;
      closeReports("post_id IN (SELECT id FROM posts WHERE topic_id = ?)", t.id, byId);
    }
    // Also in topics of others that are gone at the moment, because they may come back
    for (const p of db.all("SELECT p.* FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = ?1 AND (t.deleted_at IS NULL OR (t.user_id <> ?1 AND p.id <> t.first_post_id)) AND (p.deleted_at IS NULL OR p.pending > 0) ORDER BY p.id", u.id)) {
      setPostDeleted(p, db.get("SELECT * FROM topics WHERE id = ?", p.topic_id)!, byId, true); posts++;
      closeReports("post_id = ?", p.id, byId);
    }
    // Conversations in which nobody ever answered, except those with a message that somebody reported
    const lonely = db.all(`SELECT m.conversation_id id FROM messages m WHERE m.conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id = ?1 UNION SELECT conversation_id FROM conversation_left WHERE user_id = ?1)
      AND NOT EXISTS (SELECT 1 FROM other_reports r JOIN messages x ON x.id = r.ref WHERE r.kind = 'message' AND r.handled_at IS NULL AND x.conversation_id = m.conversation_id)
      GROUP BY m.conversation_id HAVING MIN(m.user_id) = ?1 AND MAX(m.user_id) = ?1`, u.id);
    for (const { id } of lonely) eraseConversation(id);
    db.run("DELETE FROM notifications WHERE actor_id = ?", u.id);
    db.run("DELETE FROM events WHERE user_id = ?", u.id);
    db.run("UPDATE users SET bio = '', title = '', location = '', signature = '' WHERE id = ?", u.id);
    logAction(byId, "Removed as spam", `${u.username}: ${plural(topics, "topic", "topics")}, ${plural(posts, "post", "posts")}`, profile(u));
    ban(u, byId, 0, reason);
  });
}
/** Only for fresh accounts, so that one click can't wipe out a long-standing member. */
export const looksNew = (u: Row) => u.post_count <= 20 && u.created_at > Date.now() - 30 * DAY;

/* ---------- Objections ---------- */

export const canObject = (d: Row) => !d.objected_at && !d.withdrawn_at && d.created_at > Date.now() - OBJECTION_TIME;
export function object(d: Row, text: string) {
  db.run("UPDATE decisions SET objection = ?, objected_at = ? WHERE id = ? AND objected_at IS NULL", text, Date.now(), d.id);
}

/** Team members never see or decide objections to do with themselves. */
const objectionWhere = (a: Access) => `d.objected_at IS NOT NULL AND d.answered_at IS NULL AND d.user_id <> ${Number(a.user!.id)} AND (${a.team("ban") ? "d.kind = 'ban' OR" : ""} ${a.team("warn") ? "d.kind = 'warning' OR (d.kind IN ('post', 'topic') AND d.post_id IS NULL) OR (d.kind = 'reply' AND d.topic_id IS NULL) OR" : ""}
  (d.kind IN ('post', 'topic') AND (SELECT t.forum_id FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = d.post_id) IN ${idList(a.forums("approve"))}) OR
  (d.kind = 'reply' AND (SELECT t.forum_id FROM topics t WHERE t.id = d.topic_id) IN ${idList(a.forums("approve"))}))`;
export const objections = (a: Access) => db.all(
  `SELECT d.*, u.username, b.username by_name, (SELECT p.body FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.id = d.post_id AND ${a.topics}) body FROM decisions d JOIN users u ON u.id = d.user_id JOIN users b ON b.id = d.by_id WHERE ${objectionWhere(a)} ORDER BY d.objected_at LIMIT 200`);
export const objectionFor = (a: Access, id: number) => db.get(`SELECT d.* FROM decisions d WHERE d.id = ? AND ${objectionWhere(a)}`, id);

export function answer(d: Row, byId: number, withdraw: boolean, text: string) {
  db.tx(() => {
    const now = Date.now();
    const u = db.get("SELECT * FROM users WHERE id = ?", d.user_id)!;
    db.run("UPDATE decisions SET answer = ?, answered_at = ?, read_at = NULL, withdrawn_at = COALESCE(withdrawn_at, ?) WHERE id = ?", text, now, withdraw ? now : null, d.id);
    if (withdraw) {
      if (d.kind === "ban" && u.ban_id === d.id) unban(u, byId);
      if (d.kind === "warning") liftBanOf(d, byId);
      if (d.kind === "reply") db.run("DELETE FROM topic_stops WHERE decision_id = ?", d.id);
      const post = d.post_id && db.get("SELECT * FROM posts WHERE id = ?", d.post_id);
      const topic = post && db.get("SELECT * FROM topics WHERE id = ?", post.topic_id);
      if (d.kind === "post" && post?.deleted_at) setPostDeleted(post, topic, byId, false);
      if (d.kind === "topic" && topic?.deleted_at) setTopicDeleted(topic, false);
    }
    logAction(byId, withdraw ? "Objection accepted" : "Objection rejected", u.username, profile(u));
    sendAnswer(u, d, withdraw, text);
    tellUser(u.id, wants(u, "push", "decision"));
  });
}

/* ---------- What is waiting ---------- */

/** What was removed meanwhile needs no decision. Nobody but an administrator handles a report about themselves, or sees who sent it. */
const reportWhere = (a: Access) => `r.handled_at IS NULL AND t.forum_id IN ${idList(a.forums("approve"))} AND (p.deleted_at IS NULL OR p.pending = 2) AND (t.deleted_at IS NULL OR t.pending = 2)${a.isAdmin ? "" : ` AND p.user_id <> ${Number(a.user!.id)}`}`;
/** Whether this member may bring back a post that was hidden after reports. */
export const mayKeep = (a: Access, authorId: number) => a.isAdmin || a.user!.id !== authorId;
/** From the few that wait to their posts: the other way round, MySQL would go through all posts. */
const WAITING = "(SELECT id FROM posts WHERE pending = 1 UNION SELECT first_post_id FROM topics WHERE pending = 1) x JOIN posts p ON p.id = x.id JOIN topics t ON t.id = p.topic_id";
const waitingWhere = (a: Access) => `t.forum_id IN ${idList(a.forums("approve"))}
  AND ((p.pending = 1 AND t.deleted_at IS NULL) OR (t.pending = 1 AND p.id = t.first_post_id))`;
const REPORTS = "reports r JOIN posts p ON p.id = r.post_id JOIN topics t ON t.id = p.topic_id";
export const mayHandleReport = (a: Access, id: number) => !!db.get(`SELECT 1 FROM ${REPORTS} WHERE r.id = ? AND ${reportWhere(a)}`, id);
/** The first open report about a post, which stands for all of them. */
export const reportAbout = (a: Access, postId: number): number | undefined => db.value(`SELECT MIN(r.id) FROM ${REPORTS} WHERE r.post_id = ? AND ${reportWhere(a)}`, postId) ?? undefined;
export const mayHandlePost = (a: Access, id: number) => !!db.get(`SELECT 1 FROM ${WAITING} WHERE p.id = ? AND ${waitingWhere(a)}`, id);
/** All of them, or those about one post. */
export const openReports = (a: Access, postId = 0) => db.all(
  `SELECT r.*, p.body, p.user_id author_id, a.username author, u.username reporter, t.title, t.forum_id, t.first_post_id, (p.pending = 2 OR (t.pending = 2 AND t.first_post_id = p.id)) hidden FROM ${REPORTS}
   JOIN users u ON u.id = r.user_id JOIN users a ON a.id = p.user_id WHERE ${reportWhere(a)}${postId ? ` AND r.post_id = ${Number(postId)}` : ""} ORDER BY r.id LIMIT 500`);
export const waitingPosts = (a: Access, postId = 0) => db.all(
  `SELECT p.id, p.html, p.created_at, p.user_id, u.username, t.id topic_id, t.title, t.pending topic_pending FROM ${WAITING} JOIN users u ON u.id = p.user_id
   WHERE ${waitingWhere(a)}${postId ? ` AND p.id = ${Number(postId)}` : ""} ORDER BY p.id LIMIT 200`);
const reported = (a: Access): number => db.value(`SELECT COUNT(DISTINCT r.post_id) FROM ${REPORTS} WHERE ${reportWhere(a)}`);
const unapproved = (a: Access): number => db.value(`SELECT COUNT(*) FROM ${WAITING} WHERE ${waitingWhere(a)}`);
const objected = (a: Access): number => db.value(`SELECT COUNT(*) FROM decisions d WHERE ${objectionWhere(a)}`);
export const openCases = (a: Access): number => reported(a) + unapproved(a) + objected(a) + waitingCount(a) + openCount(a);
/** The same for each tab of the page for moderators. */
export const caseCounts = (a: Access) => ({ reports: reported(a) + openCount(a) + waitingCount(a, "illegal"), approval: unapproved(a), objections: objected(a), messages: waitingCount(a, "contact") });

/** What is known about an author when their posts are judged. `points` still count, `removed` were not taken back. */
export interface Standing { created_at: number; post_count: number; banned: boolean; points: number; removed: number }
export function standings(ids: number[]): Map<number, Standing> {
  const list = idList([...new Set(ids)]);
  const past = new Map(db.all(`SELECT user_id, SUM(CASE WHEN kind = 'warning' AND (ends_at IS NULL OR ends_at > ?) THEN points ELSE 0 END) points, SUM(CASE WHEN kind IN ('post', 'topic') THEN 1 ELSE 0 END) removed
    FROM decisions WHERE user_id IN ${list} AND withdrawn_at IS NULL GROUP BY user_id`, Date.now()).map((d) => [d.user_id as number, d]));
  return new Map(db.all(`SELECT * FROM users WHERE id IN ${list}`).map((u) => { const d = past.get(u.id); return [u.id as number, { created_at: u.created_at, post_count: u.post_count, banned: isBanned(u), points: Number(d?.points ?? 0), removed: Number(d?.removed ?? 0) }]; }));
}
