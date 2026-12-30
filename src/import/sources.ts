/** Where the other forum software keeps what we need. Every function only reads. */
import type { Row } from "../db.ts";
import { wrapOld } from "../old-passwords.ts";
import { smf, vbulletin, woltlab } from "./more-sources.ts";
import { at, deliver, grouped, hash, map, thread, time, unserialize, type OldMessage, type OldPoll, type Place, type Source } from "./shape.ts";
import { entities, fromBBCode, fromDiscourse, fromFlarum, oldPhpbb, plainOf, unwrap, type Context } from "./text.ts";
export type { Place, Source, Upload } from "./shape.ts";

/** Splits the ids out of phpBB's “u_2:g_5:u_7”. */
const people = (s: string | null) => [...(s ?? "").matchAll(/(?:^|:)u_(\d+)/g)].map((m) => Number(m[1]));
const phpbbText = (text: string | null, uid: string | null, x: Context) => fromBBCode(/^<[rt][ >]/.test(text ?? "") ? unwrap(text!) : oldPhpbb(text ?? "", uid ?? ""), x);

/** Older versions keep a mark behind every tag, as in [b:1a2b]. */
const phpbbPlain = (s: string | null) => entities(unwrap(s ?? "").replace(/\[(\/?\w+(?:=[^\]]*)?):[0-9a-z]{5,8}\]/g, "[$1]"));

const phpbb: Source = {
  title: "phpBB", core: ["users", "forums", "topics", "posts"], folder: "files", pictures: "images/avatars/upload", indexes: [["profile_fields_data", "user_id"], ["banlist", "ban_userid"], ["bans", "ban_userid"], ["privmsgs_to", "msg_id"]],
  tables: {
    users: "user_id# user_type# username user_password user_email user_regdate# user_lastvisit# user_from user_sig user_sig_bbcode_uid user_avatar user_avatar_type", config: "config_name config_value",
    profile_fields_data: "user_id# pf_phpbb_location", banlist: "ban_userid# ban_end# ban_give_reason ban_exclude#", bans: "ban_userid# ban_end# ban_reason_display",
    forums: "forum_id# parent_id# left_id# forum_type# forum_name forum_desc forum_desc_uid",
    topics: "topic_id# forum_id# topic_title topic_poster# topic_first_poster_name topic_time# topic_views# topic_type# topic_status# topic_visibility# topic_approved# poll_title poll_start# poll_length# poll_max_options# poll_vote_change#",
    poll_options: "poll_option_id# topic_id# poll_option_text", poll_votes: "topic_id# poll_option_id# vote_user_id#",
    privmsgs: "msg_id# root_level# author_id# message_time# message_subject message_text bbcode_uid to_address", privmsgs_to: "msg_id# user_id# pm_deleted#",
    posts: "post_id# topic_id# poster_id# post_time# post_username post_text bbcode_uid post_edit_time# post_visibility# post_approved#",
    attachments: "attach_id# post_msg_id# in_message# poster_id# physical_filename real_filename",
  },
  users: (d) => {
    const salt = d.all("SELECT config_value v FROM {config} WHERE config_name = 'avatar_salt'")[0]?.v ?? "";
    // Bans have a table of their own since phpBB 4.
    return map(d.each(`SELECT u.*, COALESCE(p.pf_phpbb_location, u.user_from) place, b.ban_userid banned, b.ban_end, b.reason FROM {users} u LEFT JOIN {profile_fields_data} p ON p.user_id = u.user_id
      LEFT JOIN (SELECT ban_userid, ban_end, ban_give_reason reason FROM {banlist} WHERE COALESCE(ban_exclude, 0) = 0 UNION ALL SELECT ban_userid, ban_end, ban_reason_display FROM {bans}) b ON b.ban_userid = u.user_id AND b.ban_userid > 0
      WHERE u.user_type <> 2 GROUP BY u.user_id ORDER BY u.user_id`), (u) => ({
      id: u.user_id, name: entities(u.username), email: entities(u.user_email ?? ""), pass: hash("phpbb", u.user_password), created: at(u.user_regdate), seen: at(u.user_lastvisit), verified: u.user_type !== 1,
      banned: !!u.banned, bannedUntil: at(u.ban_end) || null, reason: entities(u.reason ?? ""), location: entities(u.place ?? ""), signature: (x) => phpbbText(u.user_sig, u.user_sig_bbcode_uid, x),
      picture: /^(?:1|avatar\.driver\.upload)$/.test(u.user_avatar_type ?? "") && /^\d+_\d+\.\w+$|^\d+\.\w+$/.test(u.user_avatar ?? "") ? [`${salt}_${parseInt(u.user_avatar)}.${u.user_avatar.split(".")[1]}`] : undefined }));
  },
  places: (d) => map(d.each("SELECT * FROM {forums} WHERE forum_type < 2"), (f) => ({ id: f.forum_id, parent: f.parent_id, kind: f.forum_type ? "forum" : "category", title: entities(f.forum_name), description: plainOf(oldPhpbb(unwrap(f.forum_desc ?? ""), f.forum_desc_uid ?? "")), position: f.left_id })),
  topics: (d) => map(d.each("SELECT * FROM {topics} WHERE topic_status <> 2 AND COALESCE(topic_visibility, topic_approved, 1) = 1 ORDER BY topic_time, topic_id"), (t) => ({
    id: t.topic_id, forum: t.forum_id, user: t.topic_poster, guest: entities(t.topic_first_poster_name ?? ""), title: entities(t.topic_title), created: at(t.topic_time), pinned: t.topic_type > 0, locked: t.topic_status === 1, views: t.topic_views })),
  posts: (d) => map(d.each("SELECT * FROM {posts} WHERE COALESCE(post_visibility, post_approved, 1) = 1 ORDER BY post_time, post_id"), (p) => ({
    id: p.post_id, topic: p.topic_id, user: p.poster_id, guest: entities(p.post_username ?? ""), created: at(p.post_time), edited: at(p.post_edit_time),
    text: (x) => phpbbText(p.post_text, p.bbcode_uid, x) })),
  // The newest attachment has the number 0 in the text.
  *uploads(d) {
    let post = 0, n = 0;
    for (const a of d.each("SELECT * FROM {attachments} WHERE COALESCE(in_message, 0) = 0 ORDER BY post_msg_id, attach_id DESC")) {
      if (a.post_msg_id !== post) { post = a.post_msg_id; n = 0; }
      yield { id: String(n++), post, user: a.poster_id, name: entities(a.real_filename ?? ""), paths: [a.physical_filename] };
    }
  },
  *polls(d) {
    const options = grouped(d.each("SELECT * FROM {poll_options} ORDER BY topic_id, poll_option_id"), "topic_id"), votes = grouped(d.each("SELECT * FROM {poll_votes}"), "topic_id");
    for (const t of d.each("SELECT * FROM {topics} WHERE poll_start > 0")) yield { topic: t.topic_id, question: plainOf(phpbbPlain(t.poll_title)), options: (options.get(t.topic_id) ?? []).map((o) => ({ id: o.poll_option_id, text: plainOf(phpbbPlain(o.poll_option_text)) })),
      votes: (votes.get(t.topic_id) ?? []).map((v) => ({ option: v.poll_option_id, user: v.vote_user_id })), most: t.poll_max_options || 1, closes: t.poll_length ? at(t.poll_start + t.poll_length) : 0, change: !!t.poll_vote_change, names: false, later: false };
  },
  *messages(d) {
    for (const m of d.each("SELECT * FROM {privmsgs} ORDER BY message_time, msg_id")) yield* deliver({ title: entities(m.message_subject ?? ""), user: m.author_id, created: at(m.message_time), text: (x) => phpbbText(m.message_text, m.bbcode_uid, x) },
      String(m.root_level || m.msg_id), people(m.to_address), d.all("SELECT DISTINCT user_id FROM {privmsgs_to} WHERE msg_id = ? AND COALESCE(pm_deleted, 0) = 0", m.msg_id).map((r) => r.user_id));
  },
};

const mybb: Source = {
  title: "MyBB", core: ["users", "forums", "threads", "posts"], folder: "uploads", indexes: [["banned", "uid"]],
  tables: {
    users: "uid# username password salt email regdate# lastactive# usergroup# usertitle signature avatar avatartype", banned: "uid# lifted# reason",
    forums: "fid# name description linkto type pid# disporder#",
    threads: "tid# fid# subject uid# username dateline# views# sticky# closed visible#", polls: "pid# tid# question dateline# options timeout# closed# multiple# public# maxoptions#", pollvotes: "pid# uid# voteoption#",
    privatemessages: "pmid# uid# fromid# recipients folder# subject message dateline#",
    posts: "pid# tid# uid# username dateline# message edittime# visible#",
    attachments: "aid# pid# uid# filename attachname visible#",
  },
  users: (d) => map(d.each("SELECT u.*, b.uid banned, b.lifted, b.reason FROM {users} u LEFT JOIN {banned} b ON b.uid = u.uid GROUP BY u.uid ORDER BY u.uid"), (u) => ({
    id: u.uid, name: entities(u.username), email: u.email ?? "", pass: /^[0-9a-f]{32}$/i.test(u.password ?? "") && u.salt ? wrapOld("mybb", u.password, u.salt) : hash("hash", u.password), created: at(u.regdate), seen: at(u.lastactive), verified: u.usergroup !== 5,
    banned: !!u.banned, bannedUntil: at(u.lifted) || null, reason: u.reason ?? "", title: u.usertitle ?? "", signature: (x) => fromBBCode(u.signature ?? "", x),
    picture: u.avatartype === "upload" ? [(u.avatar ?? "").replace(/\?.*$/, "").replace(/^\.?\/?(?:uploads\/)?/, "")] : undefined })),
  places: (d) => map(d.each("SELECT * FROM {forums} WHERE COALESCE(linkto, '') = ''"), (f) => ({ id: f.fid, parent: f.pid, kind: f.type === "c" ? "category" : "forum", title: entities(f.name), description: plainOf(entities(f.description ?? "")), position: f.disporder })),
  topics: (d) => map(d.each("SELECT * FROM {threads} WHERE visible = 1 AND COALESCE(closed, '') NOT LIKE 'moved|%' ORDER BY dateline, tid"), (t) => ({
    id: t.tid, forum: t.fid, user: t.uid, guest: t.username, title: t.subject, created: at(t.dateline), pinned: !!t.sticky, locked: t.closed === "1", views: t.views })),
  posts: (d) => map(d.each("SELECT * FROM {posts} WHERE visible = 1 ORDER BY dateline, pid"), (p) => ({ id: p.pid, topic: p.tid, user: p.uid, guest: p.username, created: at(p.dateline), edited: at(p.edittime), text: (x) => fromBBCode(p.message ?? "", x) })),
  uploads: (d) => map(d.each("SELECT * FROM {attachments} WHERE pid > 0 AND visible = 1 ORDER BY pid, aid"), (a) => ({ id: String(a.aid), post: a.pid, user: a.uid, name: a.filename ?? "", paths: [a.attachname] })),
  *polls(d) {
    const votes = grouped(d.each("SELECT * FROM {pollvotes}"), "pid");
    for (const p of d.each("SELECT * FROM {polls} ORDER BY pid")) yield { topic: p.tid, question: p.question ?? "", options: String(p.options ?? "").split("||~|~||").map((text, i) => ({ id: i + 1, text })), votes: (votes.get(p.pid) ?? []).map((v) => ({ option: v.voteoption, user: v.uid })),
      most: p.multiple ? p.maxoptions ?? 0 : 1, closes: p.closed ? at(p.dateline) || 1 : p.timeout ? at(p.dateline + p.timeout * 86_400) : 0, change: false, names: !!p.public, later: false };
  },
  // Every member has a copy, also the sender. Folder 3 holds drafts, folder 4 what was thrown away.
  *messages(d) {
    let same: Row[] = [];
    const send = function* (): Generator<OldMessage> {
      const m = same[0];
      if (!m) return;
      const to = unserialize(m.recipients ?? ""), list = to instanceof Map ? to.get("to") : undefined;
      yield* deliver({ title: m.subject ?? "", user: m.fromid, created: at(m.dateline), text: (x) => fromBBCode(m.message ?? "", x) }, thread(m.subject ?? ""), list instanceof Map ? [...list.values()].map(Number) : [], same.map((x) => x.uid));
    };
    for (const m of d.each("SELECT * FROM {privatemessages} WHERE folder NOT IN (3, 4) ORDER BY dateline, fromid, subject, message, recipients, pmid")) {
      const l = same[0];
      if (l && !(l.dateline === m.dateline && l.fromid === m.fromid && l.subject === m.subject && l.message === m.message && l.recipients === m.recipients)) { yield* send(); same = []; }
      same.push(m);
    }
    yield* send();
  },
};

const flarum: Source = {
  title: "Flarum", core: ["users", "discussions", "posts"], folder: "", pictures: "public/assets/avatars", indexes: [["discussion_tag", "discussion_id"], ["dialog_user", "dialog_id"], ["recipients", "discussion_id"]],
  tables: {
    users: "id# username email is_email_confirmed# password bio avatar_url joined_at last_seen_at suspended_until suspend_reason",
    tags: "id# name slug description parent_id# position# is_restricted#", discussion_tag: "discussion_id# tag_id#",
    discussions: "id# title created_at user_id# is_sticky# is_locked# hidden_at view_count# best_answer_post_id# is_private# is_approved#",
    polls: "id# question discussion_id# post_id# public_poll# end_date allow_multiple_votes# max_votes# settings", poll_options: "id# answer poll_id#", poll_votes: "poll_id# option_id# user_id#",
    dialogs: "id# name", dialog_messages: "id# dialog_id# user_id# content created_at hidden_at type", dialog_user: "dialog_id# user_id# joined_at left_at", recipients: "discussion_id# user_id# removed_at",
    posts: "id# number# discussion_id# created_at user_id# type content edited_at hidden_at is_private# is_approved#",
    post_likes: "post_id# user_id# created_at",
  },
  users: (d) => map(d.each("SELECT * FROM {users} ORDER BY id"), (u) => ({ id: u.id, name: u.username, email: u.email ?? "", pass: hash("hash", u.password), created: time(u.joined_at), seen: time(u.last_seen_at), verified: !!u.is_email_confirmed,
    banned: time(u.suspended_until) > Date.now(), bannedUntil: time(u.suspended_until), reason: u.suspend_reason ?? "", bio: u.bio ?? "", picture: /^[\w.-]+$/.test(u.avatar_url ?? "") ? [u.avatar_url] : undefined })),
  *places(d) {
    yield { id: 0, parent: 0, kind: "forum", title: "General", description: "Topics without a tag", position: 1e6 };
    yield* map(d.each("SELECT * FROM {tags}"), (t): Place => ({ id: t.id, parent: t.parent_id ?? 0, kind: t.position === null && !t.is_restricted ? "label" : "forum", title: t.name, description: t.description ?? "", position: t.position ?? 0, slug: t.slug, closed: !!t.is_restricted }));
  },
  *topics(d) {
    const tags = d.all("SELECT * FROM {tags}"), byId = new Map(tags.map((t) => [t.id, t]));
    for (const t of d.each("SELECT * FROM {discussions} WHERE hidden_at IS NULL AND COALESCE(is_private, 0) = 0 AND COALESCE(is_approved, 1) = 1 ORDER BY created_at, id")) {
      const mine = d.all("SELECT tag_id FROM {discussion_tag} WHERE discussion_id = ?", t.id).map((x) => byId.get(x.tag_id)).filter((x): x is Row => !!x);
      // Only those who may see all of its tags see a topic, so a restricted one comes first. A child tag says more than the tag above it.
      const weight = (x: Row) => (x.is_restricted ? 2 : 0) + (x.parent_id ? 1 : 0), place = mine.filter((x) => x.position !== null || x.is_restricted).sort((a, b) => weight(b) - weight(a))[0];
      yield { id: t.id, forum: place?.id ?? 0, labels: mine.filter((x) => x.position === null && !x.is_restricted).map((x) => x.id), user: t.user_id ?? 0, title: t.title, created: time(t.created_at), pinned: !!t.is_sticky, locked: !!t.is_locked, views: t.view_count ?? 0, solution: t.best_answer_post_id ?? 0 };
    }
  },
  posts: (d) => map(d.each("SELECT * FROM {posts} WHERE type = 'comment' AND hidden_at IS NULL AND COALESCE(is_private, 0) = 0 AND COALESCE(is_approved, 1) = 1 ORDER BY created_at, id"), (p) => ({ id: p.id, topic: p.discussion_id, user: p.user_id ?? 0, created: time(p.created_at), edited: time(p.edited_at), text: (x) => fromFlarum(p.content ?? "", x) })),
  likes: (d) => map(d.each("SELECT * FROM {post_likes}"), (l) => ({ post: l.post_id, user: l.user_id, at: time(l.created_at) })),
  // The extension fof/polls. Older versions keep some of it as JSON.
  *polls(d) {
    const options = grouped(d.each("SELECT * FROM {poll_options} ORDER BY id"), "poll_id"), votes = grouped(d.each("SELECT * FROM {poll_votes} WHERE user_id IS NOT NULL"), "poll_id");
    for (const p of d.each("SELECT x.*, COALESCE(p.discussion_id, x.discussion_id) topic FROM {polls} x LEFT JOIN {posts} p ON p.id = x.post_id WHERE COALESCE(p.number, 1) = 1 ORDER BY x.id")) {
      let s: Row = {};
      try { s = JSON.parse(p.settings ?? "{}") ?? {}; } catch { /* then without */ }
      yield { topic: p.topic, question: p.question ?? "", options: (options.get(p.id) ?? []).map((o) => ({ id: o.id, text: o.answer ?? "" })), votes: (votes.get(p.id) ?? []).map((v) => ({ option: v.option_id, user: v.user_id })),
        most: p.allow_multiple_votes ?? s.allow_multiple_votes ? Number(p.max_votes ?? s.max_votes) || 0 : 1, closes: time(p.end_date), change: true, names: !!(p.public_poll ?? s.public_poll), later: !!s.hide_votes };
    }
  },
  // flarum/messages since version 2, and private discussions from fof/byobu.
  *messages(d) {
    const last = (m: Row) => time(m.created_at), all: (OldMessage & { id: number })[] = [];
    for (const m of d.each("SELECT m.*, x.name FROM {dialog_messages} m JOIN {dialogs} x ON x.id = m.dialog_id WHERE m.hidden_at IS NULL AND COALESCE(m.type, 'comment') = 'comment'")) all.push({ id: m.id, key: `dialog ${m.dialog_id}`, title: m.name ?? "", user: m.user_id ?? 0, created: last(m), text: (x) => fromFlarum(m.content ?? "", x),
      // Whoever joined later doesn't get what was written before. A minute is left, because both are stored one after the other.
      members: d.all("SELECT user_id, joined_at FROM {dialog_user} WHERE dialog_id = ? AND left_at IS NULL", m.dialog_id).filter((u) => time(u.joined_at) <= last(m) + 60_000).map((u) => u.user_id) });
    for (const p of d.each("SELECT p.*, x.title FROM {posts} p JOIN {discussions} x ON x.id = p.discussion_id WHERE p.type = 'comment' AND p.hidden_at IS NULL AND COALESCE(p.is_private, 0) = 0 AND x.is_private = 1 AND x.hidden_at IS NULL")) all.push({ id: p.id, key: `discussion ${p.discussion_id}`, title: p.title ?? "", user: p.user_id ?? 0, created: last(p), text: (x) => fromFlarum(p.content ?? "", x),
      members: d.all("SELECT DISTINCT user_id FROM {recipients} WHERE discussion_id = ? AND user_id IS NOT NULL AND removed_at IS NULL", p.discussion_id).map((u) => u.user_id) });
    yield* all.sort((a, b) => a.created - b.created || a.id - b.id);
  },
};

/** Without polls whose result only the team may see, and those where answers get a rank: there is nothing like that here. */
const FIRST_POLL = "SELECT * FROM {polls} WHERE post_id = ? AND COALESCE(type, 0) IN (0, 1, 2) AND COALESCE(results, 0) <> 3 ORDER BY id LIMIT 1";

const discourse: Source = {
  title: "Discourse", core: ["users", "categories", "topics", "posts"], folder: "public", indexes: [["user_emails", "user_id"], ["user_passwords", "user_id"], ["user_profiles", "user_id"], ["discourse_solved_solved_topics", "topic_id"], ["topic_custom_fields", "topic_id"], ["uploads", "id"], ["topic_allowed_users", "topic_id"]],
  tables: {
    users: "id# username created_at last_seen_at active# staged# suspended_till title password_hash salt password_algorithm uploaded_avatar_id#", user_passwords: "user_id# password_hash password_salt password_algorithm",
    user_emails: "user_id# email primary#", user_profiles: "user_id# bio_raw location",
    categories: "id# name slug description parent_category_id# position# topic_id# read_restricted#",
    topics: "id# title created_at user_id# category_id# archetype pinned_at closed# archived# deleted_at visible# views#",
    posts: "id# topic_id# user_id# raw created_at last_version_at version# post_type# deleted_at hidden# post_number#",
    polls: "id# post_id# name type# status# results# visibility# max# close_at title", poll_options: "id# poll_id# html", poll_votes: "poll_id# poll_option_id# user_id#", topic_allowed_users: "topic_id# user_id#",
    post_actions: "post_id# user_id# post_action_type_id# deleted_at created_at", discourse_solved_solved_topics: "topic_id# answer_post_id#", topic_custom_fields: "topic_id# name value",
    uploads: "id# sha1 url original_filename user_id#", post_uploads: "post_id# upload_id#", upload_references: "upload_id# target_id# target_type",
  },
  users: (d) => map(d.each(`SELECT u.*, e.email, w.password_hash new_hash, w.password_salt new_salt, w.password_algorithm new_kind, p.bio_raw, p.location, a.url avatar FROM {users} u LEFT JOIN {uploads} a ON a.id = u.uploaded_avatar_id LEFT JOIN {user_emails} e ON e.user_id = u.id AND e."primary" = 1
      LEFT JOIN {user_passwords} w ON w.user_id = u.id LEFT JOIN {user_profiles} p ON p.user_id = u.id WHERE u.id > 0 GROUP BY u.id ORDER BY u.id`), (u) => {
    const h = u.new_hash ?? u.password_hash ?? "", salt = u.new_salt ?? u.salt ?? "", rounds = /^\$pbkdf2-sha256\$i=(\d+),l=32\$$/.exec(u.new_kind ?? u.password_algorithm ?? "$pbkdf2-sha256$i=64000,l=32$")?.[1];
    return { id: u.id, name: u.username, email: u.email ?? "", pass: /^[0-9a-f]{64}$/.test(h) && salt && Number(rounds) > 0 && Number(rounds) <= 2_000_000 ? wrapOld("pbkdf2", h, salt, rounds!) : "", created: time(u.created_at), seen: time(u.last_seen_at), verified: !!u.active,
      banned: time(u.suspended_till) > Date.now(), bannedUntil: time(u.suspended_till), location: u.location ?? "", bio: u.bio_raw ?? "", title: u.title ?? "", picture: u.avatar ? [u.avatar.replace(/^\//, ""), u.avatar.replace(/^\/?uploads\//, "")] : undefined };
  }),
  places: (d) => map(d.each("SELECT * FROM {categories}"), (c) => ({ id: c.id, parent: c.parent_category_id ?? 0, kind: "forum", title: c.name, description: entities((c.description ?? "").replace(/<[^>]*>/g, "")), position: c.position ?? 0, slug: c.slug, closed: !!c.read_restricted })),
  topics: (d) => map(d.each(`SELECT t.*, COALESCE(s.answer_post_id, CAST(f.value AS INTEGER), 0) solution FROM {topics} t LEFT JOIN {discourse_solved_solved_topics} s ON s.topic_id = t.id LEFT JOIN {topic_custom_fields} f ON f.topic_id = t.id AND f.name = 'accepted_answer_post_id'
      WHERE t.archetype <> 'private_message' AND t.deleted_at IS NULL AND COALESCE(t.visible, 1) = 1 AND t.id NOT IN (SELECT topic_id FROM {categories} WHERE topic_id IS NOT NULL) GROUP BY t.id ORDER BY t.created_at, t.id`), (t) => ({
    id: t.id, forum: t.category_id ?? 0, user: t.user_id, title: t.title, created: time(t.created_at), pinned: !!t.pinned_at, locked: !!(t.closed || t.archived), views: t.views ?? 0, solution: t.solution })),
  posts: (d) => map(d.each("SELECT * FROM {posts} WHERE post_type IN (1, 2) AND deleted_at IS NULL AND COALESCE(hidden, 0) = 0 AND raw <> '' ORDER BY created_at, id"), (p) => ({
    id: p.id, topic: p.topic_id, number: p.post_number, user: p.user_id ?? 0, created: time(p.created_at), edited: p.version > 1 ? time(p.last_version_at) : 0,
    // The first poll of a topic becomes a real one, see below.
    text: (x) => fromDiscourse(p.post_number === 1 && d.all(FIRST_POLL, p.id).length ? p.raw.replace(/\[poll\b[^\]]*\][\s\S]*?\[\/poll\]/, "") : p.raw, x) || (p.post_number === 1 ? "(poll)" : "") })),
  likes: (d) => map(d.each("SELECT * FROM {post_actions} WHERE post_action_type_id = 2 AND deleted_at IS NULL"), (l) => ({ post: l.post_id, user: l.user_id, at: time(l.created_at) })),
  uploads: (d) => map(d.each("SELECT DISTINCT x.post_id, u.* FROM (SELECT post_id, upload_id FROM {post_uploads} UNION SELECT target_id, upload_id FROM {upload_references} WHERE target_type = 'Post') x JOIN {uploads} u ON u.id = x.upload_id ORDER BY 1, u.id"), (u) => ({
    id: u.sha1 ?? "", post: u.post_id, user: u.user_id, name: u.original_filename ?? "", paths: [(u.url ?? "").replace(/^\//, ""), (u.url ?? "").replace(/^\/?uploads\//, "")] })),
  *polls(d): Generator<OldPoll> {
    const options = grouped(d.each("SELECT * FROM {poll_options} ORDER BY id"), "poll_id"), votes = grouped(d.each("SELECT * FROM {poll_votes}"), "poll_id");
    for (const post of d.each("SELECT DISTINCT p.id, p.topic_id FROM {posts} p JOIN {polls} x ON x.post_id = p.id WHERE p.post_number = 1")) for (const p of d.all(FIRST_POLL, post.id)) yield {
      topic: post.topic_id, question: p.title ?? "", options: (options.get(p.id) ?? []).map((o) => ({ id: o.id, text: entities((o.html ?? "").replace(/<[^>]*>/g, "")) })), votes: (votes.get(p.id) ?? []).map((v) => ({ option: v.poll_option_id, user: v.user_id })),
      most: p.type === 1 ? p.max ?? 0 : 1, closes: p.status === 1 ? 1 : time(p.close_at), change: true, names: p.visibility === 1, later: p.results > 0 };
  },
  messages: (d) => map(d.each("SELECT p.*, t.title FROM {posts} p JOIN {topics} t ON t.id = p.topic_id WHERE t.archetype = 'private_message' AND t.deleted_at IS NULL AND p.post_type = 1 AND p.deleted_at IS NULL AND COALESCE(p.hidden, 0) = 0 AND p.raw <> '' AND p.user_id > 0 ORDER BY p.created_at, p.id"), (p) => ({
    key: String(p.topic_id), title: p.title ?? "", user: p.user_id, created: time(p.created_at), text: (x) => fromDiscourse(p.raw, { ...x, topicPost: () => undefined }), members: d.all("SELECT DISTINCT user_id FROM {topic_allowed_users} WHERE topic_id = ?", p.topic_id).map((u) => u.user_id) })),
};

const xenforo: Source = {
  title: "XenForo", core: ["user", "node", "thread", "post"], folder: "internal_data/attachments", pictures: "data/avatars", indexes: [["conversation_recipient", "conversation_id"], ["user_authenticate", "user_id"], ["user_ban", "user_id"], ["user_profile", "user_id"], ["thread_question", "thread_id"], ["attachment_data", "data_id"]],
  tables: {
    user: "user_id# username email user_state is_banned# register_date# last_activity# custom_title avatar_date#", user_authenticate: "user_id# data", user_ban: "user_id# end_date# user_reason", user_profile: "user_id# location about signature",
    poll: "poll_id# content_type content_id# question public_votes# max_votes# close_date# change_vote# view_results_unvoted#", poll_response: "poll_response_id# poll_id# response", poll_vote: "user_id# poll_response_id# poll_id#",
    conversation_master: "conversation_id# title", conversation_recipient: "conversation_id# user_id# recipient_state", conversation_message: "message_id# conversation_id# message_date# user_id# username message",
    node: "node_id# title description node_type_id parent_node_id# lft#",
    thread: "thread_id# node_id# title user_id# username post_date# sticky# discussion_state discussion_open# discussion_type view_count#", thread_question: "thread_id# solution_post_id#",
    post: "post_id# thread_id# user_id# username post_date# message message_state last_edit_date#",
    attachment: "attachment_id# data_id# content_type content_id#", attachment_data: "data_id# user_id# filename file_key file_hash",
    reaction_content: "content_type content_id# reaction_user_id# reaction_date#", liked_content: "content_type content_id# like_user_id# like_date#",
  },
  users: (d) => map(d.each(`SELECT u.*, a.data, b.end_date, b.user_reason, p.location, p.about, p.signature FROM {user} u LEFT JOIN {user_authenticate} a ON a.user_id = u.user_id LEFT JOIN {user_ban} b ON b.user_id = u.user_id
      LEFT JOIN {user_profile} p ON p.user_id = u.user_id GROUP BY u.user_id ORDER BY u.user_id`), (u) => ({
    id: u.user_id, name: u.username, email: u.email ?? "", pass: hash("hash", /\$(?:2[abxy]\$\d\d\$[./0-9A-Za-z]{53}|[PH]\$[./0-9A-Za-z]{31})/.exec((u.data ?? "").replaceAll("\\/", "/"))?.[0] ?? ""), created: at(u.register_date), seen: at(u.last_activity), verified: u.user_state === "valid",
    banned: !!u.is_banned, bannedUntil: at(u.end_date) || null, reason: u.user_reason ?? "", location: u.location ?? "", bio: plainOf(u.about ?? ""), title: plainOf(u.custom_title ?? ""), signature: (x) => fromBBCode(u.signature ?? "", x),
    picture: u.avatar_date ? ["o", "h", "l", "m"].map((size) => `${size}/${Math.floor(u.user_id / 1000)}/${u.user_id}.jpg`) : undefined })),
  places: (d) => map(d.each("SELECT * FROM {node} WHERE node_type_id IN ('Category', 'Forum')"), (n) => ({ id: n.node_id, parent: n.parent_node_id ?? 0, kind: n.node_type_id === "Category" ? "category" : "forum", title: n.title, description: plainOf(n.description ?? ""), position: n.lft })),
  topics: (d) => map(d.each("SELECT t.*, q.solution_post_id FROM {thread} t LEFT JOIN {thread_question} q ON q.thread_id = t.thread_id WHERE t.discussion_state = 'visible' AND COALESCE(t.discussion_type, '') <> 'redirect' ORDER BY t.post_date, t.thread_id"), (t) => ({
    id: t.thread_id, forum: t.node_id, user: t.user_id, guest: t.username, title: t.title, created: at(t.post_date), pinned: !!t.sticky, locked: t.discussion_open === 0, views: t.view_count, solution: t.solution_post_id ?? 0 })),
  posts: (d) => map(d.each("SELECT * FROM {post} WHERE message_state = 'visible' ORDER BY post_date, post_id"), (p) => ({ id: p.post_id, topic: p.thread_id, user: p.user_id, guest: p.username, created: at(p.post_date), edited: at(p.last_edit_date), text: (x) => fromBBCode(p.message ?? "", x) })),
  likes: (d) => map(d.each("SELECT content_id, reaction_user_id who, reaction_date day FROM {reaction_content} WHERE content_type = 'post' UNION SELECT content_id, like_user_id, like_date FROM {liked_content} WHERE content_type = 'post'"), (l) => ({ post: l.content_id, user: l.who, at: at(l.day) })),
  uploads: (d) => map(d.each("SELECT a.attachment_id, a.content_id, x.* FROM {attachment} a JOIN {attachment_data} x ON x.data_id = a.data_id WHERE a.content_type = 'post' ORDER BY a.content_id, a.attachment_id"), (a) => ({
    id: String(a.attachment_id), post: a.content_id, user: a.user_id, name: a.filename ?? "", paths: [a.file_key, a.file_hash].filter(Boolean).map((k) => `${Math.floor(a.data_id / 1000)}/${a.data_id}-${k}.data`) })),
  *polls(d) {
    const options = grouped(d.each("SELECT * FROM {poll_response} ORDER BY poll_response_id"), "poll_id"), votes = grouped(d.each("SELECT * FROM {poll_vote}"), "poll_id");
    for (const p of d.each("SELECT * FROM {poll} WHERE content_type = 'thread' ORDER BY poll_id")) yield { topic: p.content_id, question: p.question ?? "", options: (options.get(p.poll_id) ?? []).map((o) => ({ id: o.poll_response_id, text: o.response ?? "" })),
      votes: (votes.get(p.poll_id) ?? []).map((v) => ({ option: v.poll_response_id, user: v.user_id })), most: p.max_votes ?? 1, closes: at(p.close_date), change: !!p.change_vote, names: !!p.public_votes, later: p.view_results_unvoted === 0 };
  },
  messages: (d) => map(d.each("SELECT m.*, c.title FROM {conversation_message} m JOIN {conversation_master} c ON c.conversation_id = m.conversation_id ORDER BY m.message_date, m.message_id"), (m) => ({
    key: String(m.conversation_id), title: m.title ?? "", user: m.user_id, guest: m.username, created: at(m.message_date), text: (x) => fromBBCode(m.message ?? "", x),
    members: d.all("SELECT user_id FROM {conversation_recipient} WHERE conversation_id = ? AND recipient_state = 'active'", m.conversation_id).map((u) => u.user_id) })),
};

export const sources: Record<string, Source> = { phpbb, mybb, flarum, discourse, xenforo, woltlab, smf, vbulletin };
