/** WoltLab Suite and Burning Board, SMF and vBulletin. See sources.ts. */
import type { Row } from "../db.ts";
import { readable, wrapOld } from "../old-passwords.ts";
import { toMarkdown } from "../feed-reader.ts";
import { at, deliver, grouped, hash, map, thread, unserialize, type Source } from "./shape.ts";
import { entities, fromBBCode, plainOf, tidy, type Context } from "./text.ts";

const noTags = (s: string | null) => entities((s ?? "").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

/* ---------- WoltLab ---------- */

const attribute = (attrs: string, name: string) => entities(new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1] ?? "");
/** Since version 3 posts are HTML with a few tags of their own, before they were BBCode. */
export function fromWoltlab(src: string, x: Context): string {
  if (!/^\s*<(?:p|h\d|ul|ol|div|pre|table|blockquote|hr|woltlab)\b/i.test(src)) return fromBBCode(src, x);
  // toMarkdown() makes plain text of everything, so what is already Markdown waits outside.
  const kept: string[] = [], keep = (markdown: string) => `zq${kept.push(markdown) - 1}qz`;
  const text = toMarkdown(src
    .replace(/\bzq(?=\d+qz)/g, "z q")
    .replace(/<img\b([^>]*\sclass="[^"]*\bsmiley\b[^>]*)>/g, (_, a) => ` ${attribute(a, "alt").replace(/&/g, "&amp;").replace(/</g, "&lt;")} `)
    .replace(/<woltlab-metacode\b([^>]*)>([\s\S]*?)<\/woltlab-metacode>/g, (_, a, inner) => {
      if (attribute(a, "data-name") !== "attach") return inner;
      try { return keep(x.file(String(JSON.parse(Buffer.from(attribute(a, "data-attributes"), "base64").toString())[0]))); } catch { return ""; }
    })
    .replace(/\[attach=(\d+)[^\]]*\](?:\[\/attach\])?/g, (_, id) => keep(x.file(id)))
    .replace(/<woltlab-quote\b([^>]*)>/g, (_, a) => {
      const name = attribute(a, "data-author").replace(/[*_`[\]\\]/g, ""), post = /postID=(\d+)/.exec(attribute(a, "data-link"))?.[1], to = post ? x.post(post) : undefined;
      return `<blockquote>${name ? `<p>${keep(`**${name}** ${to ? `[wrote](/post/${to})` : "wrote"}:`)}</p>` : ""}`;
    }).replace(/<\/woltlab-quote>/g, "</blockquote>")
    .replace(/<woltlab-spoiler\b([^>]*)>/g, (_, a) => `<p>${keep(`::: spoiler ${attribute(a, "data-label").replace(/[\n:]/g, " ").trim().slice(0, 100)}`)}</p>`).replace(/<\/woltlab-spoiler>/g, () => `<p>${keep(":::")}</p>`), "", Infinity);
  return tidy(text.replace(/(?:\n>[ ]*){2,}(?=\n>)/g, "\n>").replace(/zq(\d+)qz/g, (all, n) => kept[Number(n)] ?? all));
}
const oldWoltlab = (h: string | null) => {
  const m = /^(?:(\w+):)?(\$2[abxy]\$\d\d\$[./0-9A-Za-z]{53}|\$[PH]\$[./0-9A-Za-z]{31})(?::|$)/.exec(h ?? "");
  return !m || !readable(m[2]) ? "" : /^(?:Bcrypt|Phpass)$/i.test(m[1] ?? "") ? wrapOld("hash", m[2]) : m[2].startsWith("$2") && /^(?:DoubleBcrypt)?$/i.test(m[1] ?? "") ? wrapOld("twice", m[2]) : "";
};
/** The number of a kind of content, which is different in every installation. */
const KIND = "(SELECT o.objectTypeID FROM {wcf_object_type} o JOIN {wcf_object_type_definition} f ON f.definitionID = o.definitionID WHERE o.objectType = ? AND f.definitionName = ?)";
const file = (r: Row, folder: string, id: number, ext = "") => r.newHash ? [`_data/${r.newExt === "bin" ? "private" : "public"}/files/${r.newHash.slice(0, 2)}/${r.newHash.slice(2, 4)}/${r.newId}-${r.newHash}.${r.newExt}`]
  : r.fileHash ? [`${folder}/${r.fileHash.slice(0, 2)}/${id}-${r.fileHash}${ext}`, `${folder}/${r.fileHash.slice(0, 2)}/${id}-${r.fileHash}.bin`] : [];

export const woltlab: Source = {
  title: "WoltLab Suite", core: ["wcf_user", "wbb_board", "wbb_thread", "wbb_post"], folder: "the main folder of WoltLab, with attachments, images and _data in it",
  // wcf1_user, wbb1_post: the number stands for the installation, the first part for the application. In front, the number is the prefix.
  rename: (t) => t.replace(/^(wcf|wbb)(\d+)_/, "$2$1_"),
  indexes: [["wcf_user_avatar", "avatarID"], ["wcf_file", "fileID"], ["wcf_conversation_to_user", "conversationID"], ["wcf_language_item", "languageItem"]],
  tables: {
    wcf_user: "userID# username email password registrationDate# lastActivityTime# activationCode# emailConfirmed banned# banReason banExpires# userTitle signature avatarID# avatarFileID#", wcf_user_avatar: "avatarID# avatarExtension fileHash", wcf_file: "fileID# filename fileHash fileExtension",
    wbb_board: "boardID# parentID# title description position# boardType#", wcf_language_item: "languageItem languageItemValue",
    wbb_thread: "threadID# boardID# topic time# userID# username views# isSticky# isDisabled# isClosed# isDeleted# movedThreadID# bestAnswerPostID#",
    wbb_post: "postID# threadID# userID# username message time# isDeleted# isDisabled# lastEditTime#",
    wcf_object_type: "objectTypeID# definitionID# objectType", wcf_object_type_definition: "definitionID# definitionName",
    wcf_attachment: "attachmentID# objectTypeID# objectID# userID# filename fileHash fileID#", wcf_like: "objectID# objectTypeID# userID# time# likeValue#",
    wcf_poll: "pollID# objectTypeID# objectID# question endTime# isChangeable# isPublic# resultsRequireVote# maxVotes#", wcf_poll_option: "optionID# pollID# optionValue showOrder#", wcf_poll_option_vote: "pollID# optionID# userID#",
    wcf_conversation: "conversationID# subject isDraft#", wcf_conversation_message: "messageID# conversationID# userID# username message time#", wcf_conversation_to_user: "conversationID# participantID# hideConversation# isInvisible# joinedAt# leftAt#",
  },
  users: (d) => map(d.each("SELECT u.*, a.avatarExtension, a.fileHash, f.fileID newId, f.fileHash newHash, f.fileExtension newExt FROM {wcf_user} u LEFT JOIN {wcf_user_avatar} a ON a.avatarID = u.avatarID LEFT JOIN {wcf_file} f ON f.fileID = u.avatarFileID ORDER BY u.userID"), (u) => ({
    id: u.userID, name: u.username, email: u.email ?? "", pass: oldWoltlab(u.password), created: at(u.registrationDate), seen: at(u.lastActivityTime), verified: !u.activationCode && !u.emailConfirmed,
    banned: !!u.banned, bannedUntil: at(u.banExpires) || null, reason: u.banReason ?? "", title: u.userTitle ?? "", signature: (x) => fromWoltlab(u.signature ?? "", x), picture: file(u, "images/avatars", u.avatarID, `.${u.avatarExtension}`) })),
  places: (d) => {
    // The name is a text of its own when it has been translated.
    const name = (s: string | null) => /^wbb\.board\.board/.test(s ?? "") ? d.all("SELECT languageItemValue v FROM {wcf_language_item} WHERE languageItem = ? LIMIT 1", s)[0]?.v ?? "" : s ?? "";
    return map(d.each("SELECT * FROM {wbb_board} WHERE COALESCE(boardType, 0) < 2"), (b) => ({ id: b.boardID, parent: b.parentID ?? 0, kind: b.boardType === 1 ? "category" : "forum", title: noTags(name(b.title)), description: noTags(name(b.description)), position: b.position ?? 0 }));
  },
  topics: (d) => map(d.each("SELECT * FROM {wbb_thread} WHERE COALESCE(isDisabled, 0) = 0 AND COALESCE(isDeleted, 0) = 0 AND movedThreadID IS NULL ORDER BY time, threadID"), (t) => ({
    id: t.threadID, forum: t.boardID, user: t.userID ?? 0, guest: t.username, title: t.topic, created: at(t.time), pinned: !!t.isSticky, locked: !!t.isClosed, views: t.views ?? 0, solution: t.bestAnswerPostID ?? 0 })),
  posts: (d) => map(d.each("SELECT * FROM {wbb_post} WHERE COALESCE(isDisabled, 0) = 0 AND COALESCE(isDeleted, 0) = 0 ORDER BY time, postID"), (p) => ({
    id: p.postID, topic: p.threadID, user: p.userID ?? 0, guest: p.username, created: at(p.time), edited: at(p.lastEditTime), text: (x) => fromWoltlab(p.message ?? "", x) })),
  likes: (d) => map(d.each(`SELECT * FROM {wcf_like} WHERE likeValue > 0 AND objectTypeID = ${KIND}`, "com.woltlab.wbb.likeablePost", "com.woltlab.wcf.like.likeableObject"), (l) => ({ post: l.objectID, user: l.userID, at: at(l.time) })),
  uploads: (d) => map(d.each(`SELECT a.*, f.filename newName, f.fileID newId, f.fileHash newHash, f.fileExtension newExt FROM {wcf_attachment} a LEFT JOIN {wcf_file} f ON f.fileID = a.fileID WHERE a.objectID > 0 AND a.objectTypeID = ${KIND} ORDER BY a.objectID, a.attachmentID`, "com.woltlab.wbb.post", "com.woltlab.wcf.attachment.objectType"), (a) => ({
    id: String(a.attachmentID), post: a.objectID, user: a.userID ?? 0, name: a.newName ?? a.filename ?? "", paths: file(a, "attachments", a.attachmentID) })),
  *polls(d) {
    const options = grouped(d.each("SELECT * FROM {wcf_poll_option} ORDER BY showOrder, optionID"), "pollID"), votes = grouped(d.each("SELECT * FROM {wcf_poll_option_vote}"), "pollID");
    for (const p of d.each(`SELECT p.*, o.threadID FROM {wcf_poll} p JOIN {wbb_post} o ON o.postID = p.objectID WHERE p.objectTypeID = ${KIND} AND o.postID = (SELECT MIN(postID) FROM {wbb_post} WHERE threadID = o.threadID) ORDER BY p.pollID`, "com.woltlab.wbb.post", "com.woltlab.wcf.poll")) yield {
      topic: p.threadID, question: p.question ?? "", options: (options.get(p.pollID) ?? []).map((o) => ({ id: o.optionID, text: o.optionValue ?? "" })), votes: (votes.get(p.pollID) ?? []).map((v) => ({ option: v.optionID, user: v.userID })),
      most: p.maxVotes ?? 1, closes: at(p.endTime), change: !!p.isChangeable, names: !!p.isPublic, later: !!p.resultsRequireVote };
  },
  *messages(d) {
    for (const m of d.each("SELECT m.*, c.subject FROM {wcf_conversation_message} m JOIN {wcf_conversation} c ON c.conversationID = m.conversationID WHERE COALESCE(c.isDraft, 0) = 0 ORDER BY m.time, m.messageID")) {
      // 2 = left for good. Whoever joined later doesn't get what was written before.
      const all = d.all("SELECT * FROM {wcf_conversation_to_user} WHERE conversationID = ? AND participantID IS NOT NULL AND COALESCE(hideConversation, 0) <> 2 AND COALESCE(leftAt, 0) = 0 AND COALESCE(joinedAt, 0) <= ?", m.conversationID, m.time);
      const one = { title: m.subject ?? "", user: m.userID ?? 0, guest: m.username, created: at(m.time), text: (x: Context) => fromWoltlab(m.message ?? "", x) }, open = all.filter((u) => !u.isInvisible).map((u) => u.participantID);
      if (open.length) yield { ...one, key: String(m.conversationID), members: open };
      for (const u of all) if (u.isInvisible) yield { ...one, key: `${m.conversationID}|${u.participantID}`, members: [u.participantID] };
    }
  },
};

/* ---------- SMF ---------- */

const smfText = (s: string | null, x: Context) => fromBBCode(entities((s ?? "").replace(/<br ?\/?>/g, "\n").replace(/&nbsp;/g, " ")), x);

export const smf: Source = {
  title: "SMF", core: ["members", "boards", "topics", "messages"], folder: "attachments", pictures: "custom_avatar", indexes: [["ban_items", "id_member"], ["attachments", "id_member"], ["pm_recipients", "id_pm"], ["messages", "id_msg"]],
  tables: {
    members: "id_member# member_name real_name passwd email_address date_registered# last_login# is_activated# usertitle signature", ban_items: "id_ban_group# id_member#", ban_groups: "id_ban_group# expire_time# cannot_access# cannot_login# reason",
    categories: "id_cat# cat_order# name", boards: "id_board# id_cat# id_parent# board_order# name description redirect member_groups",
    topics: "id_topic# is_sticky# id_board# id_first_msg# id_member_started# id_poll# num_views# locked# approved# id_redirect_topic#",
    messages: "id_msg# id_topic# poster_time# id_member# subject poster_name modified_time# body approved#", user_likes: "id_member# content_type content_id# like_time#",
    attachments: "id_attach# id_msg# id_member# attachment_type# filename file_hash approved#",
    polls: "id_poll# question voting_locked# max_votes# expire_time# hide_results# change_vote#", poll_choices: "id_poll# id_choice# label", log_polls: "id_poll# id_member# id_choice#",
    personal_messages: "id_pm# id_pm_head# id_member_from# deleted_by_sender# from_name msgtime# subject body", pm_recipients: "id_pm# id_member# bcc# deleted#",
  },
  users: (d) => map(d.each(`SELECT u.*, b.id_member banned, b.expire_time, b.reason, a.id_attach, a.attachment_type, a.filename, a.file_hash FROM {members} u LEFT JOIN (SELECT i.id_member, g.expire_time, g.reason FROM {ban_items} i JOIN {ban_groups} g ON g.id_ban_group = i.id_ban_group
      WHERE i.id_member > 0 AND (g.cannot_access = 1 OR g.cannot_login = 1)) b ON b.id_member = u.id_member LEFT JOIN {attachments} a ON a.id_member = u.id_member AND a.id_member > 0 GROUP BY u.id_member ORDER BY u.id_member`), (u) => ({
    id: u.id_member, name: entities(u.real_name || u.member_name), email: u.email_address ?? "", pass: readable(u.passwd ?? "") || /^[0-9a-f]{40}$/i.test(u.passwd ?? "") ? wrapOld("smf", u.passwd, entities(u.member_name).toLowerCase()) : "", created: at(u.date_registered), seen: at(u.last_login), verified: u.is_activated % 10 === 1,
    banned: !!u.banned, bannedUntil: at(u.expire_time) || null, reason: entities(u.reason ?? ""), title: entities(u.usertitle ?? ""), signature: (x) => smfText(u.signature, x), picture: u.id_attach ? u.attachment_type === 1 ? [u.filename] : smfFiles(u) : undefined })),
  // Categories have numbers of their own, so they get negative ones here.
  *places(d) {
    yield* map(d.each("SELECT * FROM {categories}"), (c) => ({ id: -c.id_cat, parent: 0, kind: "category" as const, title: noTags(c.name), description: "", position: c.cat_order * 100_000 }));
    // Group 0 are members without a group, -1 are guests.
    yield* map(d.each("SELECT b.*, c.cat_order FROM {boards} b LEFT JOIN {categories} c ON c.id_cat = b.id_cat WHERE COALESCE(b.redirect, '') = ''"), (b) => ({ id: b.id_board, parent: b.id_parent || -b.id_cat, kind: "forum" as const, title: noTags(b.name), description: noTags(b.description), position: (b.cat_order ?? 0) * 100_000 + b.board_order, closed: b.member_groups !== null && !/(?:^|,)(?:-1|0)(?:,|$)/.test(b.member_groups) }));
  },
  topics: (d) => map(d.each("SELECT t.*, m.subject, m.poster_time, m.poster_name FROM {topics} t JOIN {messages} m ON m.id_msg = t.id_first_msg WHERE COALESCE(t.approved, 1) = 1 AND COALESCE(t.id_redirect_topic, 0) = 0 ORDER BY m.poster_time, t.id_topic"), (t) => ({
    id: t.id_topic, forum: t.id_board, user: t.id_member_started, guest: entities(t.poster_name ?? ""), title: entities(t.subject ?? ""), created: at(t.poster_time), pinned: !!t.is_sticky, locked: !!t.locked, views: t.num_views })),
  posts: (d) => map(d.each("SELECT * FROM {messages} WHERE COALESCE(approved, 1) = 1 ORDER BY poster_time, id_msg"), (p) => ({ id: p.id_msg, topic: p.id_topic, user: p.id_member, guest: entities(p.poster_name ?? ""), created: at(p.poster_time), edited: at(p.modified_time), text: (x) => smfText(p.body, x) })),
  likes: (d) => map(d.each("SELECT * FROM {user_likes} WHERE content_type = 'msg'"), (l) => ({ post: l.content_id, user: l.id_member, at: at(l.like_time) })),
  // Type 3 are the small previews.
  uploads: (d) => map(d.each("SELECT a.*, m.id_member owner FROM {attachments} a JOIN {messages} m ON m.id_msg = a.id_msg WHERE a.id_msg > 0 AND COALESCE(a.attachment_type, 0) = 0 AND COALESCE(a.approved, 1) = 1 ORDER BY a.id_msg, a.id_attach"), (a) => ({ id: String(a.id_attach), post: a.id_msg, user: a.owner, name: entities(a.filename ?? ""), paths: smfFiles(a) })),
  *polls(d) {
    const options = grouped(d.each("SELECT * FROM {poll_choices} ORDER BY id_poll, id_choice"), "id_poll"), votes = grouped(d.each("SELECT * FROM {log_polls} WHERE id_member > 0"), "id_poll");
    for (const p of d.each("SELECT p.*, t.id_topic FROM {polls} p JOIN {topics} t ON t.id_poll = p.id_poll")) yield { topic: p.id_topic, question: entities(p.question ?? ""), options: (options.get(p.id_poll) ?? []).map((o) => ({ id: o.id_choice, text: entities(o.label ?? "") })),
      votes: (votes.get(p.id_poll) ?? []).map((v) => ({ option: v.id_choice, user: v.id_member })), most: p.max_votes ?? 1, closes: p.voting_locked ? 1 : at(p.expire_time), change: !!p.change_vote, names: false, later: p.hide_results > 0 };
  },
  *messages(d) {
    for (const m of d.each("SELECT * FROM {personal_messages} ORDER BY msgtime, id_pm")) {
      const to = d.all("SELECT * FROM {pm_recipients} WHERE id_pm = ?", m.id_pm);
      yield* deliver({ title: entities(m.subject ?? ""), user: m.id_member_from, guest: entities(m.from_name ?? ""), created: at(m.msgtime), text: (x) => smfText(m.body, x) }, String(m.id_pm_head || m.id_pm), to.filter((r) => !r.bcc).map((r) => r.id_member),
        [...(m.deleted_by_sender ? [] : [m.id_member_from]), ...to.filter((r) => !r.deleted).map((r) => r.id_member)]);
    }
  },
};
function smfFiles(a: Row): string[] { return a.file_hash ? [`${a.id_attach}_${a.file_hash}.dat`, `${a.id_attach}_${a.file_hash}`] : []; }

/* ---------- vBulletin ---------- */

/** Bit 4 of the options: topics can be written there. Otherwise it only holds other forums. */
const HOLDS_TOPICS = 4;

export const vbulletin: Source = {
  title: "vBulletin", core: ["user", "forum", "thread", "post", "usergroup"], folder: "the folder with the attachments, if they are stored as files", pictures: "customavatars", indexes: [["usertextfield", "userid"], ["userban", "userid"], ["customavatar", "userid"], ["pm", "pmtextid"]],
  tables: {
    user: "userid# username password salt email joindate# lastactivity# usergroupid# usertitle customtitle# avatarrevision#", usertextfield: "userid# signature", userban: "userid# liftdate# reason", customavatar: "userid# visible#", usergroup: "usergroupid#",
    forum: "forumid# parentid# title title_clean description description_clean displayorder# options# link",
    thread: "threadid# forumid# title postuserid# postusername dateline# views# sticky# visible# open# pollid#", post: "postid# threadid# userid# username dateline# pagetext visible#", editlog: "postid# dateline#",
    attachment: "attachmentid# filedataid# userid# filename contentid# contenttypeid# postid# visible# state", contenttype: "contenttypeid# class",
    poll: "pollid# question dateline# options active# timeout# multiple# public#", pollvote: "pollid# userid# voteoption#",
    pm: "pmid# pmtextid# userid# folderid#", pmtext: "pmtextid# fromuserid# fromusername title message touserarray dateline#",
  },
  // Group 3 waits for the email to be confirmed.
  users: (d) => map(d.each(`SELECT u.*, x.signature, b.userid banned, b.liftdate, b.reason, a.userid avatar FROM {user} u LEFT JOIN {usertextfield} x ON x.userid = u.userid LEFT JOIN {userban} b ON b.userid = u.userid
      LEFT JOIN {customavatar} a ON a.userid = u.userid AND a.visible = 1 GROUP BY u.userid ORDER BY u.userid`), (u) => ({
    id: u.userid, name: entities(u.username), email: entities(u.email ?? ""), pass: /^[0-9a-f]{32}$/i.test(u.password ?? "") ? wrapOld("vb", u.password, u.salt ?? "") : hash("hash", u.password), created: at(u.joindate), seen: at(u.lastactivity), verified: u.usergroupid !== 3,
    banned: !!u.banned, bannedUntil: at(u.liftdate) || null, reason: entities(u.reason ?? ""), title: u.customtitle ? noTags(u.usertitle) : "", signature: (x) => fromBBCode(u.signature ?? "", x),
    picture: u.avatar ? [`avatar${u.userid}_${u.avatarrevision ?? 0}.gif`] : undefined })),
  places: (d) => map(d.each("SELECT * FROM {forum} WHERE COALESCE(link, '') = ''"), (f) => ({ id: f.forumid, parent: Math.max(0, f.parentid), kind: f.options & HOLDS_TOPICS ? "forum" : "category", title: noTags(f.title_clean || f.title), description: noTags(f.description_clean || f.description), position: f.displayorder ?? 0 })),
  // open = 10 only points to a topic that was moved.
  topics: (d) => map(d.each("SELECT * FROM {thread} WHERE visible = 1 AND open <> 10 ORDER BY dateline, threadid"), (t) => ({
    id: t.threadid, forum: t.forumid, user: t.postuserid, guest: entities(t.postusername ?? ""), title: entities(t.title ?? ""), created: at(t.dateline), pinned: !!t.sticky, locked: t.open === 0, views: t.views })),
  posts: (d) => map(d.each("SELECT p.*, e.edited FROM {post} p LEFT JOIN (SELECT postid, MAX(dateline) edited FROM {editlog} GROUP BY postid) e ON e.postid = p.postid WHERE p.visible = 1 ORDER BY p.dateline, p.postid"), (p) => ({
    id: p.postid, topic: p.threadid, user: p.userid, guest: entities(p.username ?? ""), created: at(p.dateline), edited: at(p.edited), text: (x) => fromBBCode(p.pagetext ?? "", x) })),
  // Version 3 names the post, version 4 any content together with its kind.
  uploads: (d) => map(d.each("SELECT a.*, COALESCE(a.postid, a.contentid) post FROM {attachment} a WHERE (a.postid > 0 OR a.contenttypeid = (SELECT contenttypeid FROM {contenttype} WHERE class = 'Post')) AND COALESCE(a.visible, 1) = 1 AND COALESCE(a.state, 'visible') = 'visible' ORDER BY 2, a.attachmentid"), (a) => {
    const name = `${a.filedataid ?? a.attachmentid}.attach`;
    return { id: String(a.attachmentid), post: a.post, user: a.userid, name: entities(a.filename ?? ""), paths: [`${String(a.userid).split("").join("/")}/${name}`, `${a.userid}/${name}`] };
  }),
  *polls(d) {
    const votes = grouped(d.each("SELECT * FROM {pollvote} WHERE userid > 0"), "pollid");
    for (const p of d.each("SELECT p.*, t.threadid FROM {poll} p JOIN {thread} t ON t.pollid = p.pollid AND t.open <> 10")) yield { topic: p.threadid, question: plainOf(entities(p.question ?? "")), options: String(p.options ?? "").split("|||").map((text, i) => ({ id: i + 1, text: plainOf(entities(text)) })),
      votes: (votes.get(p.pollid) ?? []).map((v) => ({ option: v.voteoption, user: v.userid })), most: p.multiple ? 0 : 1, closes: p.active === 0 ? 1 : p.timeout ? at(p.dateline + p.timeout * 86_400) : 0, change: false, names: !!p.public, later: false };
  },
  *messages(d) {
    for (const m of d.each("SELECT * FROM {pmtext} ORDER BY dateline, pmtextid")) {
      // Either everybody at once, or in two lists: cc for all to see, bcc for nobody.
      const list = unserialize(m.touserarray ?? ""), cc = list instanceof Map ? list.has("cc") || list.has("bcc") ? list.get("cc") : list : undefined;
      yield* deliver({ title: entities(m.title ?? ""), user: m.fromuserid, guest: entities(m.fromusername ?? ""), created: at(m.dateline), text: (x) => fromBBCode(m.message ?? "", x) }, thread(entities(m.title ?? "")), cc instanceof Map ? [...cc.keys()].map(Number).filter((n) => n > 0) : [],
        d.all("SELECT DISTINCT userid FROM {pm} WHERE pmtextid = ?", m.pmtextid).map((r) => r.userid));
    }
  },
};
