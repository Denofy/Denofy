/** Data export and account deletion (GDPR Art. 15, 17 and 20). */
import { randomBytes } from "node:crypto";
import { Access, LABELS, type AnyRight } from "./access.ts";
import { itemsOf } from "./attached.ts";
import { db, type Row } from "./db.ts";
import * as files from "./files.ts";
import { forgetVotes, leaveConversation } from "./forum.ts";
import { asleep } from "./extension.ts";
import { emit, erasePersonal, personalData } from "./hooks.ts";
import { FRESH } from "./mail.ts";
import * as search from "./search.ts";
import { hashPassword } from "./util.ts";

const iso = (t: number | null) => (t ? new Date(t).toISOString() : null);

/** As an address that a browser can open. */
const picture = (table: "avatars" | "covers", id: number): string | null => { const p = db.get(`SELECT mime, data FROM ${table} WHERE user_id = ?`, id); return p ? `data:${p.mime};base64,${Buffer.from(p.data).toString("base64")}` : null; };

export function exportUser(u: Row) {
  // Titles belong to those who started the topics, and to everybody who can still see them
  const access = new Access(u), titled = (rows: Row[]) => rows.map(({ forum_id, author_id, ...r }) => author_id !== u.id && !access.sees({ forum_id, user_id: author_id }) ? { ...r, ...("topic" in r ? { topic: "" } : { title: "" }) } : r);
  const dated = (rows: Row[]) => rows.map((r) => ({ ...r, created_at: iso(r.created_at) }));
  return {
    exported_at: iso(Date.now()),
    account: { id: u.id, name: u.username, email: u.email, email_confirmed_at: iso(u.email_verified_at), email_refused: u.mail_refused ? { days: u.mail_refused, last_at: iso(u.mail_refused_at), answer: u.mail_answer } : null, email_notifications: { mentions: !!u.mail_mentions, replies: !!u.mail_replies, messages: !!u.mail_messages, topics: !!u.mail_topics, weekly: !!u.mail_weekly, solutions: !!u.mail_solutions, solved_topics: !!u.mail_solved, reactions: !!u.mail_reactions, reminders: !!u.mail_reminders, badges: !!u.mail_badges, groups: !!u.mail_groups, waiting_posts: !!u.mail_waiting },
      not_shown_on_the_site: u.here_off.split(" ").filter(Boolean), no_browser_messages: u.push_off.split(" ").filter(Boolean), who_sees_profile: u.see_profile, who_sees_online: u.see_online, who_may_write: u.may_write, shows_what_was_read: !!u.show_read, private_calendar_address: !!u.calendar_key, invited_by: u.invited_by, title: u.title, location: u.location, bio: u.bio, signature: u.signature, language: u.language, theme: u.skin, registered_at: iso(u.created_at), last_seen_at: iso(u.last_seen_at), agreed_to_rules_at: iso(u.rules_at), confirmed_to_be_at_least: u.age_confirmed || null, reminded_of_unused_account_at: iso(u.unused_mail_at) },
    pictures: { avatar: picture("avatars", u.id), cover: picture("covers", u.id) },
    earlier_names: db.all("SELECT name, changed_at, by_id FROM old_names WHERE user_id = ? ORDER BY id", u.id).map((o) => ({ name: o.name, until: iso(o.changed_at), changed_by: o.by_id ? "administrators" : "me" })),
    posts: dated(titled(db.all("SELECT p.id, t.title topic, p.body, p.created_at, t.forum_id, t.user_id author_id FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = ? ORDER BY p.id", u.id))),
    earlier_versions_of_posts: dated(db.all("SELECT r.post_id, r.body, r.created_at FROM revisions r JOIN posts p ON p.id = r.post_id WHERE r.user_id = ?1 AND p.user_id = ?1 ORDER BY r.id", u.id)),
    entries: db.all("SELECT id, title, summary FROM topics t WHERE user_id = ? AND (summary <> '' OR EXISTS (SELECT 1 FROM data_values v WHERE v.topic_id = t.id)) ORDER BY id", u.id).map((t) => ({ title: t.title, summary: t.summary, fields: db.all("SELECT f.title name, v.value FROM data_values v JOIN data_fields f ON f.id = v.field_id WHERE v.topic_id = ? ORDER BY f.position, f.id", t.id) })),
    albums_and_versions: db.all("SELECT p.id, v.name, v.link, r.stars FROM posts p LEFT JOIN versions v ON v.post_id = p.id LEFT JOIN ratings r ON r.post_id = p.id WHERE p.user_id = ? AND (v.post_id IS NOT NULL OR r.post_id IS NOT NULL OR EXISTS (SELECT 1 FROM attachments a WHERE a.post_id = p.id)) ORDER BY p.id", u.id)
      .map((p) => ({ post_id: p.id, ...(p.name ? { version: p.name, link: p.link } : {}), ...(p.stars ? { stars: p.stars } : {}), files: itemsOf(p.id).map((f) => ({ name: f.name, caption: f.note })) })),
    messages: dated(db.all("SELECT c.title subject, m.html, m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.user_id = ? AND m.added = 0 ORDER BY m.id", u.id)),
    received_messages: dated(db.all("SELECT c.title subject, w.username sender, m.html, m.created_at FROM conversation_members x JOIN conversations c ON c.id = x.conversation_id JOIN messages m ON m.conversation_id = c.id JOIN users w ON w.id = m.user_id WHERE x.user_id = ?1 AND m.user_id <> ?1 AND m.id >= x.since_id AND m.deleted_at IS NULL AND m.added = 0 ORDER BY m.id", u.id)),
    drafts: db.all("SELECT key, title, body, updated_at FROM drafts WHERE user_id = ?", u.id).map((d) => ({ ...d, updated_at: iso(d.updated_at) })),
    scheduled_topics: db.all("SELECT s.title, t.title reply_to, s.body, s.publish_at FROM scheduled s LEFT JOIN topics t ON t.id = s.topic_id WHERE s.user_id = ?", u.id).map((d) => ({ ...d, publish_at: iso(d.publish_at) })),
    files: dated(db.all("SELECT * FROM files WHERE user_id = ? AND big_id IS NULL ORDER BY id", u.id).map((f) => ({ name: f.name, size: f.size, address: files.href(f), created_at: f.created_at }))),
    reactions: dated(db.all("SELECT post_id, type, created_at FROM reactions WHERE user_id = ? ORDER BY created_at", u.id)),
    reactions_to_messages: dated(db.all("SELECT message_id, type, created_at FROM message_reactions WHERE user_id = ? ORDER BY created_at", u.id)),
    votes: db.all("SELECT p.question, o.text answer FROM poll_votes v JOIN poll_options o ON o.id = v.option_id JOIN polls p ON p.topic_id = o.topic_id WHERE v.user_id = ?", u.id),
    followed_topics: titled(db.all("SELECT t.id, t.title, t.forum_id, t.user_id author_id FROM follows f JOIN topics t ON t.id = f.topic_id WHERE f.user_id = ?", u.id)),
    groups: dated(db.all("SELECT g.name, x.created_at FROM user_groups x JOIN groups g ON g.id = x.group_id WHERE x.user_id = ? ORDER BY x.created_at", u.id)),
    own_permissions: db.all("SELECT r.name, r.value, n.title place FROM member_rights r LEFT JOIN nodes n ON n.id = r.node_id WHERE r.user_id = ?", u.id).map((r) => ({ permission: LABELS[r.name as AnyRight] ?? r.name, allowed: r.value > 0, place: r.place ?? "everywhere" })),
    group_requests: dated(db.all("SELECT g.name, r.text, r.created_at FROM group_requests r JOIN groups g ON g.id = r.group_id WHERE r.user_id = ? ORDER BY r.created_at", u.id)),
    profile_fields: db.all("SELECT f.title, v.value FROM profile_values v JOIN profile_fields f ON f.id = v.field_id WHERE v.user_id = ?", u.id),
    badges: dated(db.all("SELECT b.title, x.reason, x.created_at FROM user_badges x JOIN badges b ON b.id = x.badge_id WHERE x.user_id = ? ORDER BY x.created_at", u.id)),
    following_and_muting: db.all("SELECT kind, ref id, level FROM watches WHERE user_id = ?", u.id).map((w) => ({ kind: w.kind, id: w.id, state: w.level > 0 ? "following" : "muted" })),
    bookmarks: dated(db.all("SELECT post_id, note, remind_at, created_at FROM bookmarks WHERE user_id = ? ORDER BY created_at", u.id)).map((b: Row) => ({ ...b, remind_at: iso(b.remind_at) })),
    topic_votes: dated(db.all("SELECT topic_id, created_at FROM topic_votes WHERE user_id = ? ORDER BY created_at", u.id)),
    answer_votes: dated(db.all("SELECT post_id, created_at FROM post_votes WHERE user_id = ? ORDER BY created_at", u.id)),
    reading_positions: db.all("SELECT topic_id, last_post_id, position_id FROM topic_reads WHERE user_id = ?", u.id),
    invitations: dated(db.all("SELECT note, uses, max_uses, created_at FROM invites WHERE user_id = ? ORDER BY created_at", u.id)),
    news: dated(db.all("SELECT text, created_at FROM alerts WHERE user_id = ? ORDER BY created_at", u.id)),
    browsers_with_messages: dated(db.all("SELECT device, created_at FROM push_devices WHERE user_id = ? ORDER BY created_at", u.id)),
    two_factor_login: !!u.totp_at,
    passkeys: dated(db.all("SELECT name, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at", u.id)),
    news_by_email_since: iso(u.news_at),
    messages_to_many: db.all("SELECT m.title, m.way, p.sent_at FROM mailing_people p JOIN mailings m ON m.id = p.mailing_id WHERE p.user_id = ? AND p.state = 1", u.id).map((m) => ({ title: m.title, way: m.way, sent_at: iso(m.sent_at) })),
    api_keys: dated(db.all("SELECT name, scopes, created_at FROM api_keys WHERE user_id = ? ORDER BY created_at", u.id)),
    logins_with_other_accounts: dated(db.all("SELECT s.name service, i.subject, i.created_at FROM identities i JOIN login_services s ON s.id = i.service_id WHERE i.user_id = ? ORDER BY i.created_at", u.id)),
    sites_with_access: dated(db.all("SELECT c.name, c.url address, g.scope, g.created_at, g.used_at FROM client_grants g JOIN clients c ON c.id = g.client_id WHERE g.user_id = ? ORDER BY g.created_at", u.id)).map((s: Row) => ({ ...s, used_at: s.used_at ? iso(s.used_at) : null })),
    devices: db.all("SELECT device, created_at, used_at, admin_at FROM sessions WHERE user_id = ? ORDER BY created_at", u.id).map((s) => ({ device: s.device, logged_in_at: iso(s.created_at), last_used_at: iso(s.used_at), ...(s.admin_at ? { administration_used_at: iso(s.admin_at) } : {}) })),
    failed_logins: dated(db.all("SELECT step, device, created_at FROM failed_logins WHERE user_id = ? ORDER BY id", u.id)),
    blocked_members: db.all("SELECT u.id, u.username name FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.user_id = ?", u.id),
    decisions: dated(db.all("SELECT kind, reason, post_id, topic_id, points, ends_at, created_at, objection, answer, withdrawn_at FROM decisions WHERE user_id = ? ORDER BY created_at", u.id)).map((d: Row) => ({ ...d, ends_at: iso(d.ends_at), withdrawn_at: iso(d.withdrawn_at) })),
    team_notes: dated(db.all("SELECT text, created_at FROM member_notes WHERE user_id = ? ORDER BY created_at", u.id)),
    notes_on_topics_for_the_team: dated(db.all("SELECT topic_id, text, created_at FROM topic_notes WHERE user_id = ? ORDER BY id", u.id)),
    from_the_bot: db.all("SELECT welcomed, reminded, tour, level FROM bot_members WHERE user_id = ?", u.id).map((m) => ({ welcomed: !!m.welcomed, reminded: !!m.reminded, step_of_the_tour: m.tour, highest_trust_level: m.level })),
    reports: dated(db.all("SELECT post_id, reason, created_at FROM reports WHERE user_id = ? ORDER BY created_at", u.id)),
    reports_about_messages_and_events: dated(db.all("SELECT kind, reason, created_at FROM other_reports WHERE user_id = ? ORDER BY created_at", u.id)),
    events: dated(db.all("SELECT title, place, body, starts, ends, repeats, created_at FROM events WHERE user_id = ? ORDER BY id", u.id)),
    answers_to_events: dated(db.all("SELECT e.title, a.day, a.answer, a.created_at FROM event_answers a JOIN events e ON e.id = a.event_id WHERE a.user_id = ? ORDER BY a.day", u.id)),
    contact: dated(db.all("SELECT kind, name, email, category, target, text, created_at, outcome, answer FROM cases WHERE user_id = ? ORDER BY created_at", u.id)),
    settings_of_extensions: db.all("SELECT extension, name, value FROM extension_choices WHERE user_id = ? ORDER BY extension, name", u.id),
    from_extensions: personalData(u.id),
    // They can't be asked now, but whoever wants to know what is stored should hear that there may be more
    extensions_that_are_off: asleep(),
  };
}

/** The last full administrator who can log in. Limited ones don't count. */
export const isLastAdmin = (u: Row) =>
  !!db.get("SELECT 1 FROM groups WHERE id = ? AND is_admin = 1", u.group_id) &&
  !db.get("SELECT 1 FROM users u JOIN groups g ON g.id = u.group_id WHERE g.is_admin = 1 AND u.deleted_at IS NULL AND (u.banned_at IS NULL OR u.banned_until < ?) AND u.id <> ?", Date.now(), u.id);

/** Entries of the log that begin with the name of the member they are about, but lead somewhere else. */
const NAMED = ["Replies stopped", "Replies allowed again", "Exceptions of a member changed", "Account deleted"];
function forgetInLog(names: string[], name: string) {
  for (const n of new Set(names)) for (const l of db.all(`SELECT id, target FROM mod_log WHERE action IN (${NAMED.map(() => "?").join(", ")}) AND SUBSTR(target, 1, CHAR_LENGTH(?)) = ?`, ...NAMED, n, n)) {
    // Not Annabel, if Anna goes
    if (!/^[\p{L}\p{N}_-]/u.test(l.target.slice(n.length))) db.run("UPDATE mod_log SET target = ? WHERE id = ?", name + l.target.slice(n.length), l.id);
  }
}
const GONE = "<p><em>Removed at the request of the author.</em></p>";
/** Empties the private messages that are marked for it. Those the team still has to look at wait until then. */
export function eraseMessages() {
  for (const m of db.all("SELECT m.id, m.user_id FROM messages m WHERE m.erase = 1 AND NOT EXISTS (SELECT 1 FROM other_reports r WHERE r.kind = 'message' AND r.ref = m.id AND r.handled_at IS NULL)")) db.tx(() => {
    const used = db.all("SELECT f.* FROM files f WHERE f.id IN (SELECT x.file_id FROM file_uses x WHERE x.message_id = ?) AND f.user_id = ?", m.id, m.user_id);
    db.run("DELETE FROM file_uses WHERE message_id = ?", m.id);
    db.run("UPDATE messages SET html = ?, body = NULL, words = '', erase = 0 WHERE id = ?", GONE, m.id);
    for (const f of used) if (!files.isUsed(f)) files.remove(f);
  });
}

/** Removes everything personal. Posts and private messages stay without a name, or are emptied on request. Use deleteAccount, which also remembers it. */
export async function deleteUser(u: Row, withPosts: boolean, withMessages = false) {
  const hash = await hashPassword(randomBytes(32).toString("hex"));
  const name = `Deleted member ${u.id}`; // contains spaces, so nobody can register it
  db.tx(() => {
    const names = [u.username, ...db.all("SELECT name FROM old_names WHERE user_id = ?", u.id).map((o) => o.name)];
    db.run(
      `UPDATE users SET username = ?, username_key = ?, email = ?, pass_hash = ?, group_id = 2, title = '', location = '', bio = '', signature = '', skin = '',
         avatar_at = NULL, cover_at = NULL, invited_by = NULL, unused_mail_at = NULL, age_confirmed = 0, mail_weekly = 0, news_at = NULL, email_verified_at = NULL, ${FRESH}, mail_token = NULL, totp_secret = NULL, totp_at = NULL, ban_id = NULL, ban_reason = '', trust_fixed = NULL, held = 0, here_off = '', push_off = 'decision', see_profile = 'all', see_online = 'all', may_write = 'members', show_read = 0, calendar_key = NULL, last_seen_at = 0, deleted_at = ? WHERE id = ?`, name, name.toLowerCase(), `deleted-${u.id}`, hash, Date.now(), u.id);
    for (const table of ["extension_choices", "avatars", "message_reactions", "bot_members", "sessions", "password_resets", "follows", "topic_reads", "notifications", "email_tokens", "mail_queue", "recovery_codes", "login_challenges", "known_devices", "blocks", "decisions", "drafts", "scheduled", "member_notes", "announcements_seen", "user_groups", "group_requests", "covers", "profile_values", "user_badges", "watches", "bookmarks", "alerts", "push_devices", "invites", "api_keys", "passkeys", "identities", "client_codes", "client_tokens", "client_refresh", "client_grants", "old_names", "topic_stops", "mailing_people", "event_answers", "failed_logins", "member_rights"]) db.run(`DELETE FROM ${table} WHERE user_id = ?`, u.id);
    forgetVotes(u.id);
    // Open reports of illegal content still have to be looked at, but no longer say who sent them.
    db.run("DELETE FROM cases WHERE user_id = ? AND kind = 'contact'", u.id);
    db.run("UPDATE cases SET user_id = NULL, name = '', email = '' WHERE user_id = ?", u.id);
    db.run("DELETE FROM blocks WHERE blocked_id = ?", u.id);
    db.run("DELETE FROM watches WHERE kind = 'member' AND ref = ?", u.id);
    for (const n of names) db.run("DELETE FROM alerts WHERE link = ?1 OR SUBSTR(text, 1, CHAR_LENGTH(?2)) = ?2", `/member/${u.id}`, `${n} `);
    db.run("UPDATE mod_log SET target = ?, link = ? WHERE link = ? OR link LIKE ?", name, `/member/${u.id}`, `/member/${u.id}`, `/member/${u.id}-%`); // names without Latin letters aren't in the address
    forgetInLog(names, name);
    if (withMessages) { db.run("UPDATE messages SET erase = 1 WHERE user_id = ? AND added = 0", u.id); eraseMessages(); }
    // Nobody can answer any more, and the last one to go takes the conversation along
    for (const c of db.all("SELECT conversation_id id FROM conversation_members WHERE user_id = ?", u.id)) leaveConversation(c.id, u.id);
    files.removeUnusedOf(u.id);
    db.run("DELETE FROM old_ids WHERE kind IN ('member', 'name') AND new_id = ?", u.id);
    if (!withPosts) return;
    files.removeWrittenOf(u.id);
    const mine = "(SELECT id FROM posts WHERE user_id = ?)";
    db.run("DELETE FROM data_values WHERE topic_id IN (SELECT id FROM topics WHERE user_id = ?)", u.id);
    db.run("UPDATE topics SET summary = '' WHERE user_id = ?", u.id);
    db.run("DELETE FROM events WHERE user_id = ?", u.id);
    for (const t of ["versions", "ratings", "attachments", "file_uses"]) db.run(`DELETE FROM ${t} WHERE post_id IN ${mine}`, u.id);
    db.run(`DELETE FROM revisions WHERE post_id IN ${mine}`, u.id);
    for (const p of db.all("SELECT id FROM posts WHERE user_id = ?", u.id)) search.change(p.id, { body: "" });
    db.run("UPDATE posts SET body = '*Removed at the request of the author.*', html = ? WHERE user_id = ?", GONE, u.id);
  });
  // Afterwards, so that a mistake in an extension never keeps an account alive. Whatever fails here is tried again when that extension starts
  erasePersonal(u.id);
  emit("user.deleted", { userId: u.id });
}
