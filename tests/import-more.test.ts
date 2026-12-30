/** Private messages, polls, profile pictures and signatures from other forums, and the software the importer learned later. */
await import("./database.ts");
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Browser, listen } from "./browser.ts";

const dir = mkdtempSync(join(tmpdir(), "denofy-test-"));
Object.assign(process.env, { FILES_DIR: join(dir, "files") });
const { server } = await import("../src/app.ts");
const { db } = await import("../src/db.ts");
const { importForum } = await import("../src/import/run.ts");
const { unserialize, thread } = await import("../src/import/shape.ts");
const { fromWoltlab } = await import("../src/import/more-sources.ts");
const { wrapOld, verifyOld } = await import("../src/old-passwords.ts");

const PW = "a-long-test-password", guest = new Browser(), admin = new Browser();
const dump = (name: string, text: string) => { const p = join(dir, name); writeFileSync(p, text); return p; };
const put = (folder: string, path: string) => { const p = join(dir, folder, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, PNG); };
const user = (name: string) => db.get("SELECT * FROM users WHERE username = ?", name)!;
const topic = (title: string) => db.get("SELECT * FROM topics WHERE title = ?", title)!;
const bodies = (title: string): string[] => db.all("SELECT body FROM posts WHERE topic_id = ? ORDER BY id", topic(title).id).map((p) => p.body);
const picture = (name: string) => !!db.get("SELECT 1 FROM avatars WHERE user_id = ?", user(name).id);
/** What a member can read, by title: the texts, oldest first. */
const inbox = (name: string) => { const all: Record<string, string[]> = {}; for (const m of db.all("SELECT c.title, m.body FROM conversation_members x JOIN conversations c ON c.id = x.conversation_id JOIN messages m ON m.conversation_id = c.id AND m.id >= x.since_id WHERE x.user_id = ? ORDER BY c.id, m.id", user(name).id)) (all[m.title] ??= []).push(m.body); return all; };
const poll = (title: string) => { const p = db.get("SELECT * FROM polls WHERE topic_id = ?", topic(title).id)!; return { ...p, options: db.all("SELECT text, (SELECT COUNT(*) FROM poll_votes WHERE option_id = o.id) n FROM poll_options o WHERE topic_id = ? ORDER BY id", p.topic_id).map((o) => `${o.text}:${o.n}`) } as Record<string, any>; };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const md5 = (s: string) => createHash("md5").update(s).digest("hex"), T = 1200000000;

before(async () => {
  await listen(server); await admin.post("/setup", { username: "Boss", email: "boss@x.example", password: PW });
  // Somebody took the address of a member of the old forum, but never showed that it is theirs
  db.run("INSERT INTO users (username, username_key, email, pass_hash, created_at, last_seen_at) VALUES ('Thief', 'thief', 'eva@x.example', 'none', 1, 1)");
});
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });

test("Small helpers: what PHP stored, titles of answers, passwords", async () => {
  assert.deepEqual(unserialize('a:2:{s:2:"to";a:1:{i:0;s:1:"2";}i:5;s:3:"ä;";}'), new Map<string, unknown>([["to", new Map([["0", "2"]])], ["5", "ä;"]]));
  for (const x of ["", "O:3:\"Foo\":0:{}", 'a:1:{i:0;s:99:"x";}', "a:9:{", "nonsense"]) assert.equal(unserialize(x), undefined, x);
  assert.equal(thread("Re: AW: RE:Meeting "), "meeting"); assert.equal(thread("Reading list"), "reading list");
  assert.ok(await verifyOld("geheim", wrapOld("vb", md5(md5("geheim") + "a'b"), "a'b"))); assert.ok(!await verifyOld("Geheim", wrapOld("vb", md5(md5("geheim") + "ab"), "ab")));
  const sha = createHash("sha1").update("annageheim").digest("hex"); assert.ok(await verifyOld("geheim", wrapOld("smf", sha, "anna"))); assert.ok(!await verifyOld("geheim", wrapOld("smf", sha, "bert")));
  // crypt("U*U"), and the hash of that hash with the same salt
  const once = "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW"; assert.ok(await verifyOld("U*U", wrapOld("hash", once))); assert.ok(!await verifyOld("U*U", wrapOld("twice", once)));
});

test("phpBB: everything a member had, and messages only for those who were part of them", async () => {
  put("avatars", "salt_2.png"); put("avatars", "salt_4.png");
  const file = dump("phpbb.sql", `
INSERT INTO p_config (config_name, config_value) VALUES ('avatar_salt','salt');
INSERT INTO p_users (user_id, user_type, username, user_password, user_email, user_regdate, user_lastvisit, user_sig, user_sig_bbcode_uid, user_avatar, user_avatar_type) VALUES (2,0,'Ada','','ada@x.example',${T},0,'[b:1abcdefg]Hi[/b:1abcdefg]
[img:1abcdefg]https://x.example/a.png[/img:1abcdefg]','1abcdefg','2_123.png','avatar.driver.upload'),(3,0,'Bob','','bob@x.example',${T},0,'','','https://x.example/b.png','avatar.driver.remote'),(4,0,'Cid','','cid@x.example',${T},0,'plain','','../../4_1.png','avatar.driver.upload'),(5,0,'Eva','','eva@x.example',${T},0,'','','','');
INSERT INTO p_bans (ban_id, ban_userid, ban_mode, ban_item, ban_start, ban_end, ban_reason, ban_reason_display) VALUES (1,4,'user','4',0,0,'internal','Rude'),(2,0,'ip','1.2.3.4',0,0,'','x');
INSERT INTO p_forums (forum_id, parent_id, left_id, forum_type, forum_name, forum_desc, forum_desc_uid) VALUES (1,0,1,1,'P talk','','');
INSERT INTO p_topics (topic_id, forum_id, topic_title, topic_poster, topic_time, topic_type, topic_status, topic_visibility, poll_title, poll_start, poll_length, poll_max_options, poll_vote_change) VALUES (1,1,'P poll',2,${T},0,0,1,'Tea &amp; cake?',${T},86400,2,1),(2,1,'P half a poll',2,${T},0,0,1,'Only one answer',${T},0,1,0);
INSERT INTO p_posts (post_id, topic_id, poster_id, post_time, post_text, post_visibility) VALUES (1,1,2,${T},'<t>x</t>',1),(2,2,2,${T},'<t>y</t>',1);
INSERT INTO p_poll_options (poll_option_id, topic_id, poll_option_text, poll_option_total) VALUES (1,1,'Tea',1),(2,1,'Cake',2),(3,1,'None',0),(1,2,'Alone',0);
INSERT INTO p_poll_votes (topic_id, poll_option_id, vote_user_id) VALUES (1,1,2),(1,2,2),(1,3,2),(1,2,3),(1,2,3),(1,2,99);
INSERT INTO p_privmsgs (msg_id, root_level, author_id, message_time, message_subject, message_text, bbcode_uid, to_address, bcc_address) VALUES
 (1,0,2,${T},'Party','<t>For Bob and Cid</t>','','u_3:u_4','u_5'),(2,1,3,${T + 10},'Re: Party','<t>Only for Ada</t>','','u_2',''),(3,1,2,${T + 20},'Re: Party','<t>Everybody again</t>','','u_3:u_4',''),(4,0,9,${T + 30},'Gone','<t>From a deleted member</t>','','u_3',''),(5,0,2,${T + 40},'Nobody','<t>nobody kept it</t>','','u_3','');
INSERT INTO p_privmsgs_to (msg_id, user_id, author_id, pm_deleted, folder_id) VALUES (1,2,2,0,-1),(1,4,2,0,0),(1,5,2,0,0),(2,2,3,0,0),(2,3,3,0,-1),(3,2,2,0,-1),(3,3,2,0,0),(3,4,2,0,0),(4,3,9,0,0),(5,3,2,1,0);`);
  const r = await importForum({ kind: "phpbb", file, open: true, pictures: join(dir, "avatars") });
  assert.deepEqual([r.polls, r.messages, r.pictures, r.picturesMissing, r.failed], [1, 4, 1, 0, 0]);
  assert.ok(picture("Ada")); assert.ok(!picture("Bob")); assert.ok(!picture("Cid"), "an odd name isn't followed");
  assert.doesNotMatch(user("Ada").signature, /!\[/, "no pictures in signatures"); assert.match(user("Ada").signature, /Hi/); assert.equal(user("Cid").signature, "plain");
  assert.equal(user("Cid").ban_reason, "Rude");
  const p = poll("P poll"); assert.deepEqual([p.question, p.multi, p.most, p.change, p.closes_at, p.options], ["Tea & cake?", 1, 2, 1, (T + 86400) * 1000, ["Tea:1", "Cake:2", "None:0"]]);
  assert.equal(db.get("SELECT 1 FROM polls WHERE topic_id = ?", topic("P half a poll").id), undefined);
  assert.deepEqual(inbox("Ada"), { Party: ["For Bob and Cid", "Everybody again"], "Re: Party": ["Only for Ada"] }); assert.deepEqual(inbox("Cid"), { Party: ["For Bob and Cid", "Everybody again"] }, "not what went only to Ada");
  assert.deepEqual(inbox("Bob"), { "Re: Party": ["Only for Ada"], Party: ["Everybody again"], Gone: ["From a deleted member"] }, "Bob threw the first one away");
  // The blind copy went to somebody whose address an account here only claims to have
  assert.deepEqual(inbox("Thief"), {});
  assert.equal(db.value("SELECT COUNT(*) FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE m.last_read_id <> c.last_message_id"), 0); assert.equal(db.value("SELECT COUNT(*) FROM mail_queue"), 0);
});

test("MyBB, XenForo, Flarum and Discourse", async () => {
  put("mybb", "avatars/avatar_1.png");
  const to = (...n: number[]) => `a:1:{s:2:"to";a:${n.length}:{${n.map((x, i) => `i:${i};s:${String(x).length}:"${x}";`).join("")}}}`;
  const m = await importForum({ kind: "mybb", open: true, folder: join(dir, "mybb"), file: dump("mybb.sql", `
INSERT INTO mybb_users (uid, username, password, salt, email, regdate, lastactive, usergroup, usertitle, signature, avatar, avatartype) VALUES (1,'Mia','','','mia@x.example',${T},0,2,'','[i]Mia[/i]','./uploads/avatars/avatar_1.png?dateline=1','upload'),(2,'Tom','','','tom@x.example',${T},0,2,'','','','');
INSERT INTO mybb_forums (fid, name, type, pid, disporder) VALUES (1,'M talk','f',0,1);
INSERT INTO mybb_threads (tid, fid, subject, uid, username, dateline, visible) VALUES (1,1,'M poll',1,'Mia',${T},1);
INSERT INTO mybb_posts (pid, tid, uid, username, dateline, message, visible) VALUES (1,1,1,'Mia',${T},'x',1);
INSERT INTO mybb_polls (pid, tid, question, dateline, options, timeout, closed, multiple, public, maxoptions) VALUES (1,1,'Which?',${T},'One||~|~||Two',0,1,0,1,0);
INSERT INTO mybb_pollvotes (vid, pid, uid, voteoption) VALUES (1,1,1,2),(2,1,1,1),(3,1,2,2);
INSERT INTO mybb_privatemessages (pmid, uid, toid, fromid, recipients, folder, subject, message, dateline) VALUES (1,2,2,1,'${to(2)}',1,'Hi','one',${T}),(2,1,2,1,'${to(2)}',2,'Hi','one',${T}),(3,1,1,2,'${to(1)}',4,'RE: Hi','two',${T + 1}),(4,2,1,2,'${to(1)}',2,'RE: Hi','two',${T + 1}),(5,1,2,1,'${to(2)}',3,'Hi','a draft',${T + 2});`) });
  assert.deepEqual([m.polls, m.messages, m.pictures], [1, 2, 1]); assert.equal(user("Mia").signature, "*Mia*"); assert.ok(picture("Mia"));
  assert.deepEqual(inbox("Tom"), { Hi: ["one", "two"] }); assert.deepEqual(inbox("Mia"), { Hi: ["one", "two"] });
  const mp = poll("M poll"); assert.deepEqual([mp.multi, mp.names, mp.options], [0, 1, ["One:0", "Two:2"]], "one vote per member"); assert.ok(mp.closes_at < Date.now());

  put("xf", "l/0/1.jpg");
  const x = await importForum({ kind: "xenforo", open: true, pictures: join(dir, "xf"), file: dump("xf.sql", `
INSERT INTO xf_user (user_id, username, email, user_state, is_banned, register_date, last_activity, custom_title, avatar_date) VALUES (1,'Xeno','xeno@x.example','valid',0,${T},0,'',5),(2,'Mia','mia@x.example','valid',0,${T},0,'',5),(3,'Eva','eva@x.example','valid',0,${T},0,'',0);
INSERT INTO xf_user_profile (user_id, location, about, signature) VALUES (1,'','','a\nb\nc\nd\ne\nf');
INSERT INTO xf_node (node_id, title, description, node_type_id, parent_node_id, lft) VALUES (2,'X talk','','Forum',0,2);
INSERT INTO xf_thread (thread_id, node_id, title, user_id, username, post_date, discussion_state, discussion_open) VALUES (5,2,'X poll',1,'Xeno',${T},'visible',1);
INSERT INTO xf_post (post_id, thread_id, user_id, username, post_date, message, message_state) VALUES (7,5,1,'Xeno',${T},'x','visible');
INSERT INTO xf_poll (poll_id, content_type, content_id, question, public_votes, max_votes, close_date, change_vote, view_results_unvoted) VALUES (1,'thread',5,'All?',0,0,0,1,0);
INSERT INTO xf_poll_response (poll_response_id, poll_id, response) VALUES (1,1,'A'),(2,1,'B');
INSERT INTO xf_poll_vote (user_id, poll_response_id, poll_id) VALUES (1,1,1),(1,2,1);
INSERT INTO xf_conversation_master (conversation_id, title, user_id) VALUES (1,'Plan',1);
INSERT INTO xf_conversation_recipient (conversation_id, user_id, recipient_state) VALUES (1,1,'active'),(1,2,'deleted'),(1,3,'active');
INSERT INTO xf_conversation_message (message_id, conversation_id, message_date, user_id, username, message) VALUES (1,1,${T},1,'Xeno','[b]Look[/b]');`) });
  assert.deepEqual([x.polls, x.messages, x.pictures, x.matched], [1, 1, 1, 2]); assert.equal(user("Xeno").signature, "a\nb\nc\nd", "at most four lines");
  assert.deepEqual(inbox("Xeno"), { Plan: ["**Look**"] }); assert.deepEqual(Object.keys(inbox("Mia")), ["Hi"]); assert.deepEqual(inbox("Thief"), {});
  const xp = poll("X poll"); assert.deepEqual([xp.multi, xp.most, xp.later, xp.closes_at, xp.options], [1, 0, 1, null, ["A:1", "B:1"]]);

  const f = await importForum({ kind: "flarum", open: true, file: dump("flarum.sql", `
INSERT INTO users (id, username, email, is_email_confirmed, password, joined_at, avatar_url) VALUES (1,'flo','flo@x.example',1,'','2020-01-02 03:04:05','a.png'),(2,'lia','lia@x.example',1,'','2020-01-02 03:04:05',NULL),(3,'max','max@x.example',1,'','2020-01-02 03:04:05',NULL);
INSERT INTO discussions (id, title, created_at, user_id, is_private, is_approved) VALUES (1,'F poll','2020-01-02 03:04:05',1,0,1),(2,'Private talk','2020-01-02 03:04:05',1,1,1);
INSERT INTO posts (id, discussion_id, number, created_at, user_id, type, content, is_private, is_approved) VALUES (1,1,1,'2020-01-02 03:04:05',1,'comment','<t>x</t>',0,1),(2,2,1,'2020-01-02 03:04:05',1,'comment','<t>psst</t>',0,1);
INSERT INTO recipients (id, discussion_id, user_id, group_id, removed_at) VALUES (1,2,1,NULL,NULL),(2,2,2,NULL,NULL),(3,2,3,NULL,'2020-02-01 00:00:00');
INSERT INTO polls (id, question, post_id, user_id, public_poll, end_date, allow_multiple_votes, max_votes) VALUES (1,'Yes?',1,1,0,'2020-02-01 00:00:00',0,0);
INSERT INTO poll_options (id, answer, poll_id) VALUES (1,'Yes',1),(2,'No',1);
INSERT INTO poll_votes (id, poll_id, option_id, user_id) VALUES (1,1,1,2),(2,1,2,NULL);
INSERT INTO dialogs (id, type, name) VALUES (1,'direct',NULL);
INSERT INTO dialog_messages (id, dialog_id, user_id, content, created_at, type) VALUES (1,1,1,'<t>first</t>','2025-01-01 10:00:00','comment'),(2,1,2,'<t>second</t>','2025-01-03 10:00:00','comment');
INSERT INTO dialog_user (id, dialog_id, user_id, joined_at) VALUES (1,1,1,'2025-01-01 10:00:01'),(2,1,2,'2025-01-01 10:00:01'),(3,1,3,'2025-01-02 10:00:00');`) });
  assert.deepEqual([f.topics, f.polls, f.messages, f.picturesMissing], [1, 1, 3, 1]); assert.deepEqual(inbox("lia"), { "Private talk": ["psst"], Untitled: ["first", "second"] }); assert.deepEqual(inbox("max"), { Untitled: ["second"] }, "joined later");
  assert.deepEqual(poll("F poll").options, ["Yes:1", "No:0"]);

  const d = await importForum({ kind: "discourse", open: true, file: dump("discourse.sql", `
INSERT INTO users (id, username, created_at, active) VALUES (1,'dis','2020-01-01 00:00:00',1),(2,'cor','2020-01-01 00:00:00',1);
INSERT INTO user_emails (id, user_id, email, "primary") VALUES (1,1,'dis@x.example',1),(2,2,'cor@x.example',1);
INSERT INTO categories (id, name, slug, position) VALUES (4,'D talk','d',1);
INSERT INTO topics (id, title, created_at, user_id, category_id, archetype, visible) VALUES (1,'D poll','2020-01-01 00:00:00',1,4,'regular',1),(2,'D secret poll','2020-01-01 00:00:00',1,4,'regular',1),(3,'D private','2020-01-01 00:00:00',1,NULL,'private_message',1);
INSERT INTO posts (id, topic_id, user_id, raw, created_at, version, post_type, hidden, post_number) VALUES (1,1,1,'Vote! [poll type=regular]\n* a\n* b\n[/poll] Thanks','2020-01-01 00:00:00',1,1,0,1),(2,2,1,'[poll results=staff_only]\n* a\n* b\n[/poll]','2020-01-01 00:00:00',1,1,0,1),(3,3,1,'secret','2020-01-01 00:01:00',1,1,0,1),(4,3,2,'a whisper','2020-01-01 00:02:00',1,4,0,2);
INSERT INTO topic_allowed_users (id, topic_id, user_id) VALUES (1,3,1),(2,3,2);
INSERT INTO polls (id, post_id, name, type, status, results, visibility, max) VALUES (1,1,'poll',0,0,0,1,NULL),(2,2,'poll',0,0,3,0,NULL);
INSERT INTO poll_options (id, poll_id, digest, html) VALUES (1,1,'x','a <b>&amp;</b> c'),(2,1,'y','b'),(3,2,'x','a'),(4,2,'y','b');
INSERT INTO poll_votes (poll_id, poll_option_id, user_id) VALUES (1,1,2),(2,3,2);`) });
  assert.deepEqual([d.polls, d.messages], [1, 1]); assert.deepEqual(poll("D poll").options, ["a & c:1", "b:0"]); assert.equal(poll("D poll").question, "D poll"); assert.doesNotMatch(bodies("D poll")[0], /\[poll|\* a/); assert.match(bodies("D poll")[0], /Vote!.*Thanks/s);
  assert.equal(db.get("SELECT 1 FROM polls WHERE topic_id = ?", topic("D secret poll").id), undefined); assert.deepEqual(inbox("cor"), { "D private": ["secret"] });
});

test("WoltLab Suite, with numbers in the names of the tables", async () => {
  const none = { file: (id: string) => `![f${id}](/file/${id}.png)`, post: (id: string) => id === "7" ? 70 : undefined };
  assert.equal(fromWoltlab('<p>Hi <strong>you</strong> <img src="x/smilies/a.png" class="smiley" alt=":)"></p><woltlab-quote data-author="Al*an" data-link="https://x.example/thread/1-x/?postID=7#post7"><p>said</p></woltlab-quote><p>[attach=5,\'left\'][/attach]</p>', none), "Hi **you** :)\n\n> **Alan** [wrote](/post/70):\n>\n> said\n\n![f5](/file/5.png)");
  assert.match(fromWoltlab(`<woltlab-spoiler data-label="End"><p>x</p></woltlab-spoiler><p><woltlab-metacode data-name="attach" data-attributes="${Buffer.from("[9]").toString("base64")}"></woltlab-metacode></p>`, none), /^::: spoiler End\n+x\n+:::\n+!\[f9\]/);
  assert.equal(fromWoltlab("<p>before</p><table><thead><tr><th>What</th><th>How much</th></tr></thead><tbody><tr><td>Price</td><td>5 €</td></tr></tbody></table><p>after</p>", none), "before\n\n| What | How much |\n| --- | --- |\n| Price | 5 € |\n\nafter");
  assert.match(fromWoltlab(`<p>${"word ".repeat(30_000)}the end</p>`, none), /^(word ){30000}the end$/, "long posts are complete");
  assert.equal(fromWoltlab("[b]old[/b] text", none), "**old** text"); assert.doesNotMatch(fromWoltlab("<p>zq0qz <script>x</script></p>", none), /undefined|script/);
  const h = "ab" + "0".repeat(38), n = "cdef" + "0".repeat(60); put("wl", `images/avatars/ab/3-${h}.png`); put("wl", `attachments/ab/1-${h}.bin`); put("wl", `_data/public/files/cd/ef/8-${n}.png`);
  const r = await importForum({ kind: "woltlab", open: true, folder: join(dir, "wl"), file: dump("wl.sql", `
INSERT INTO wcf1_user (userID, username, email, password, registrationDate, lastActivityTime, activationCode, banned, banReason, banExpires, userTitle, signature, avatarID, avatarFileID) VALUES (1,'Wolf','wolf@x.example','Bcrypt:$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW',${T},0,0,0,NULL,0,'Chief','<p>My <em>sig</em></p>',3,NULL),(2,'Wera','wera@x.example','argon2id:x',${T},0,0,0,NULL,0,'','',NULL,8),(3,'Wim','wim@x.example','',${T},0,5,1,'Spam',0,'','',NULL,NULL);
INSERT INTO wcf1_user_avatar (avatarID, avatarName, avatarExtension, userID, fileHash) VALUES (3,'me.png','png',1,'${h}');
INSERT INTO wcf1_file (fileID, filename, fileHash, fileExtension) VALUES (8,'wera.png','${n}','png');
INSERT INTO wbb1_board (boardID, parentID, title, description, position, boardType) VALUES (1,NULL,'W area','',1,1),(2,1,'wbb.board.board2','<b>About</b>',1,0),(3,1,'Link','',2,2);
INSERT INTO wcf1_language_item (languageID, languageItem, languageItemValue) VALUES (1,'wbb.board.board2','W talk');
INSERT INTO wbb1_thread (threadID, boardID, topic, time, userID, username, views, isSticky, isDisabled, isClosed, isDeleted, movedThreadID, bestAnswerPostID) VALUES (12,2,'W topic',${T},1,'Wolf',9,1,0,0,0,NULL,78),(13,2,'W deleted',${T},1,'Wolf',9,0,0,0,1,NULL,NULL),(14,2,'W moved',${T},1,'Wolf',9,0,0,0,0,12,NULL);
INSERT INTO wbb1_post (postID, threadID, userID, username, message, time, isDeleted, isDisabled, lastEditTime) VALUES (77,12,1,'Wolf','<p>See <woltlab-metacode data-name="attach" data-attributes="${Buffer.from("[1]").toString("base64")}"></woltlab-metacode></p>',${T},0,0,0),(78,12,2,'Wera','<woltlab-quote data-author="Wolf" data-link="/?postID=77"><p>See</p></woltlab-quote><p>Yes</p>',${T + 1},0,0,0),(79,12,2,'Wera','<p>waits</p>',${T + 2},0,1,0),(80,13,1,'Wolf','<p>x</p>',${T},0,0,0);
INSERT INTO wcf1_object_type_definition (definitionID, definitionName) VALUES (1,'com.woltlab.wcf.attachment.objectType'),(2,'com.woltlab.wcf.poll'),(3,'com.woltlab.wcf.like.likeableObject');
INSERT INTO wcf1_object_type (objectTypeID, definitionID, objectType) VALUES (10,1,'com.woltlab.wbb.post'),(11,1,'com.woltlab.wcf.conversation.message'),(20,2,'com.woltlab.wbb.post'),(30,3,'com.woltlab.wbb.likeablePost');
INSERT INTO wcf1_attachment (attachmentID, objectTypeID, objectID, userID, filename, fileHash, fileID) VALUES (1,10,77,1,'cat.png','${h}',NULL),(2,11,77,1,'private.png','${h}',NULL);
INSERT INTO wcf1_like (likeID, objectID, objectTypeID, userID, time, likeValue) VALUES (1,77,30,2,${T},1),(2,78,30,1,${T},-1);
INSERT INTO wcf1_poll (pollID, objectTypeID, objectID, question, endTime, isChangeable, isPublic, resultsRequireVote, maxVotes) VALUES (1,20,77,'W?',0,1,1,1,1),(2,20,78,'In an answer',0,0,0,0,1);
INSERT INTO wcf1_poll_option (optionID, pollID, optionValue, showOrder) VALUES (1,1,'Second',2),(2,1,'First',1),(3,2,'x',1),(4,2,'y',2);
INSERT INTO wcf1_poll_option_vote (pollID, optionID, userID) VALUES (1,2,2);
INSERT INTO wcf1_conversation (conversationID, subject, isDraft) VALUES (1,'W private',0),(2,'W draft',1);
INSERT INTO wcf1_conversation_message (messageID, conversationID, userID, username, message, time) VALUES (1,1,1,'Wolf','<p>one</p>',${T}),(2,1,2,'Wera','<p>two</p>',${T + 5}),(3,2,1,'Wolf','<p>draft</p>',${T});
INSERT INTO wcf1_conversation_to_user (conversationID, participantID, username, hideConversation, isInvisible, joinedAt, leftAt) VALUES (1,1,'Wolf',0,0,0,0),(1,2,'Wera',2,0,0,0),(1,3,'Wim',0,1,0,0),(2,1,'Wolf',0,0,0,0);`) });
  assert.deepEqual([r.members, r.noPassword, r.forums, r.topics, r.posts, r.files, r.likes, r.polls, r.messages, r.pictures, r.failed], [3, 2, 1, 1, 2, 1, 1, 1, 4, 2, 0]);
  const t = topic("W topic"); assert.deepEqual([t.pinned, t.solution_id === t.last_post_id, user("Wolf").title, user("Wolf").signature, user("Wim").ban_reason, user("Wim").email_verified_at], [1, true, "Chief", "My *sig*", "Spam", null]);
  assert.match(bodies("W topic")[0], /^See !\[cat\.png\]\(\/file\//); assert.match(bodies("W topic")[1], new RegExp(`^> \\*\\*Wolf\\*\\* \\[wrote\\]\\(/post/${t.first_post_id}\\):`));
  assert.equal(db.value("SELECT title FROM nodes WHERE id = ?", t.forum_id), "W talk"); assert.deepEqual(poll("W topic").options, ["First:1", "Second:0"]); assert.ok(picture("Wolf") && picture("Wera"));
  assert.deepEqual(inbox("Wolf"), { "W private": ["one", "two"] }); assert.deepEqual(inbox("Wera"), {}); assert.deepEqual(inbox("Wim"), { "W private": ["one", "two"] });
  assert.equal(db.value("SELECT COUNT(*) FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE c.title = 'W private' AND m.conversation_id IN (SELECT conversation_id FROM conversation_members WHERE user_id = ?)", user("Wolf").id), 1, "nobody sees who got it secretly");
  assert.equal((await new Browser().post("/login", { name: "Wolf", password: "U*U" })).status, 303);
  for (const p of ["/thread/12-w-topic/", "/index.php?thread/12-w-topic/", "/forum/thread/12/"]) assert.equal((await guest.get(p)).location, `/topic/${t.id}`, p);
  assert.equal((await guest.get("/thread/12-w-topic/?postID=78")).location, `/post/${t.last_post_id}`); assert.equal((await guest.get("/user/1-wolf/")).location, `/member/${user("Wolf").id}`);
});

test("SMF and vBulletin", async () => {
  put("smf", "4_hash.dat"); put("smfa", "avatar_1.png");
  const s = await importForum({ kind: "smf", open: true, folder: join(dir, "smf"), pictures: join(dir, "smfa"), file: dump("smf.sql", `
INSERT INTO smf_members (id_member, member_name, real_name, passwd, email_address, date_registered, last_login, is_activated, usertitle, signature) VALUES (1,'Sam','Sam S','${createHash("sha1").update("samsmf-password").digest("hex")}','sam@x.example',${T},0,1,'','Hi<br>[b]there[/b]'),(2,'Sue','Sue','','sue@x.example',${T},0,11,'','');
INSERT INTO smf_ban_groups (id_ban_group, name, expire_time, cannot_access, cannot_login, reason) VALUES (1,'x',NULL,1,0,'Ads');
INSERT INTO smf_ban_items (id_ban, id_ban_group, id_member) VALUES (1,1,2),(2,1,0);
INSERT INTO smf_categories (id_cat, cat_order, name) VALUES (1,0,'S area');
INSERT INTO smf_boards (id_board, id_cat, id_parent, board_order, name, description, redirect) VALUES (1,1,0,1,'S talk','',''),(2,1,1,2,'S inside','',''),(3,1,0,3,'S link','','https://x.example');
INSERT INTO smf_topics (id_topic, is_sticky, id_board, id_first_msg, id_member_started, id_poll, num_views, locked, approved, id_redirect_topic) VALUES (5,0,2,10,1,3,7,1,1,0);
INSERT INTO smf_messages (id_msg, id_topic, poster_time, id_member, subject, poster_name, modified_time, body, approved) VALUES (10,5,${T},1,'S &quot;topic&quot;','Sam S',0,'One<br />two &lt;x&gt; [attach id=4]a.png[/attach]',1),(11,5,${T + 1},2,'Re','Sue',0,'[quote author=Sam S link=topic=5.msg10#msg10 date=1]One[/quote]Yes',1);
INSERT INTO smf_attachments (id_attach, id_msg, id_member, attachment_type, filename, file_hash, approved) VALUES (4,10,0,0,'a.png','hash',1),(5,10,0,3,'a.png_thumb','hash',1),(6,0,1,1,'avatar_1.png','',1);
INSERT INTO smf_user_likes (id_member, content_type, content_id, like_time) VALUES (2,'msg',10,${T});
INSERT INTO smf_polls (id_poll, question, voting_locked, max_votes, expire_time, hide_results, change_vote) VALUES (3,'S?',0,1,0,1,0);
INSERT INTO smf_poll_choices (id_poll, id_choice, label, votes) VALUES (3,0,'Zero',1),(3,1,'One',0);
INSERT INTO smf_log_polls (id_poll, id_member, id_choice) VALUES (3,2,0),(3,0,1);
INSERT INTO smf_personal_messages (id_pm, id_pm_head, id_member_from, deleted_by_sender, from_name, msgtime, subject, body) VALUES (1,1,1,0,'Sam S',${T},'S pm','a<br>b'),(2,1,2,1,'Sue',${T + 1},'Re: S pm','c');
INSERT INTO smf_pm_recipients (id_pm, id_member, bcc, deleted) VALUES (1,2,0,0),(2,1,0,0);`) });
  assert.deepEqual([s.members, s.topics, s.posts, s.files, s.likes, s.polls, s.messages, s.pictures], [2, 1, 2, 1, 1, 1, 2, 1]);
  const t = topic('S "topic"'); assert.match(bodies('S "topic"')[0], /^One\ntwo <x> !\[a\.png\]/); assert.match(bodies('S "topic"')[1], new RegExp(`^> \\*\\*Sam S\\*\\* \\[wrote\\]\\(/post/${t.first_post_id}\\)`));
  const talk = db.value("SELECT parent_id FROM nodes WHERE id = ?", t.forum_id); assert.equal(db.value("SELECT title FROM nodes WHERE id = ?", db.value("SELECT parent_id FROM nodes WHERE id = ?", talk)), "S area");
  assert.equal(user("Sue").ban_reason, "Ads"); assert.equal(user("Sam_S").signature, "Hi\n**there**"); assert.deepEqual(inbox("Sam_S"), { "S pm": ["a\nb", "c"] }); assert.deepEqual(inbox("Sue"), { "S pm": ["a\nb", "c"] });
  assert.deepEqual(poll('S "topic"').options, ["Zero:1", "One:0"]);
  assert.equal((await new Browser().post("/login", { name: "Sam_S", password: "smf-password" })).status, 303);
  assert.equal((await guest.get("/index.php?topic=5.0")).location, `/topic/${t.id}`); assert.equal((await guest.get("/index.php?topic=5.msg11")).location, `/post/${t.last_post_id}`);
  assert.equal((await guest.get("/index.php?board=2.0")).location, `/forum/${t.forum_id}`); assert.equal((await guest.get("/index.php?action=profile;u=1")).location, `/member/${user("Sam_S").id}`);

  put("vb", "1/2/9.attach"); put("vba", "avatar12_3.gif");
  const v = await importForum({ kind: "vbulletin", open: true, folder: join(dir, "vb"), pictures: join(dir, "vba"), file: dump("vb.sql", `
INSERT INTO usergroup (usergroupid, title) VALUES (2,'x');
INSERT INTO user (userid, username, password, salt, email, joindate, lastactivity, usergroupid, usertitle, customtitle, avatarrevision) VALUES (12,'Vic &amp; V','${md5(md5("vb-password") + "abc")}','abc','vic@x.example',${T},0,2,'<b>Pro</b>',1,3),(13,'Val','','','val@x.example',${T},0,3,'Junior',0,0),(14,'Vip','','','vip@x.example',${T},0,2,'',0,0);
INSERT INTO usertextfield (userid, signature) VALUES (12,'[url=https://x.example]me[/url]');
INSERT INTO customavatar (userid, visible) VALUES (12,1);
INSERT INTO forum (forumid, parentid, title, title_clean, description, displayorder, options, link) VALUES (1,-1,'V area','V area','',1,1,''),(2,1,'V talk','V talk','',1,7,'');
INSERT INTO thread (threadid, forumid, title, postuserid, postusername, dateline, views, sticky, visible, open, pollid) VALUES (20,2,'V &amp; topic',12,'Vic',${T},4,0,1,1,6),(21,2,'moved',12,'Vic',${T},4,0,1,10,20);
INSERT INTO post (postid, threadid, userid, username, dateline, pagetext, visible) VALUES (30,20,12,'Vic',${T},'[ATTACH=CONFIG]8[/ATTACH] hi',1),(31,20,13,'Val',${T + 1},'[QUOTE=Vic;30]hi[/QUOTE]yes',1),(32,20,13,'Val',${T + 1},'deleted',2);
INSERT INTO contenttype (contenttypeid, class) VALUES (1,'Post'),(2,'Album');
INSERT INTO attachment (attachmentid, filedataid, userid, filename, contentid, contenttypeid, state) VALUES (8,9,12,'v.png',30,1,'visible'),(9,9,12,'album.png',30,2,'visible');
INSERT INTO poll (pollid, question, dateline, options, active, timeout, multiple, public) VALUES (6,'V?',${T},'L|||R',1,0,1,0);
INSERT INTO pollvote (pollvoteid, pollid, userid, voteoption) VALUES (1,6,12,1),(2,6,12,2);
INSERT INTO pmtext (pmtextid, fromuserid, fromusername, title, message, touserarray, dateline) VALUES (1,12,'Vic','V pm','to Val, secretly to Vip','a:2:{s:2:"cc";a:1:{i:13;s:3:"Val";}s:3:"bcc";a:1:{i:14;s:3:"Vip";}}',${T}),(2,13,'Val','Re: V pm','back','a:1:{i:12;s:9:"Vic & V";}',${T + 1}),(3,12,'Vic','Broken','who got it?','a:9:{oops',${T + 2});
INSERT INTO pm (pmid, pmtextid, userid, folderid) VALUES (1,1,12,-1),(2,1,13,0),(3,1,14,0),(4,2,12,0),(5,3,13,0),(6,3,14,0);`) });
  assert.deepEqual([v.members, v.topics, v.posts, v.files, v.polls, v.pictures], [3, 1, 2, 1, 1, 1]);
  const vt = topic("V & topic"); assert.match(bodies("V & topic")[0], /^!\[v\.png\].* hi$/); assert.match(bodies("V & topic")[1], new RegExp(`^> \\*\\*Vic\\*\\* \\[wrote\\]\\(/post/${vt.first_post_id}\\)`)); assert.deepEqual(poll("V & topic").options, ["L:1", "R:1"]);
  const vic = db.get("SELECT * FROM users WHERE email = 'vic@x.example'")!; assert.deepEqual([vic.title, vic.signature, user("Val").title, user("Val").email_verified_at], ["Pro", "[me](https://x.example)", "", null]);
  assert.deepEqual(inbox("Vip"), { "V pm": ["to Val, secretly to Vip"], Broken: ["who got it?"] }); assert.deepEqual(inbox("Val"), { "V pm": ["to Val, secretly to Vip"], Broken: ["who got it?"] });
  assert.equal(db.value("SELECT MAX(n) FROM (SELECT COUNT(*) n FROM conversation_members m JOIN conversations c ON c.id = m.conversation_id WHERE c.title = 'Broken' GROUP BY m.conversation_id) x"), 1, "without a list nobody learns who else got it");
  assert.equal((await new Browser().post("/login", { name: vic.username, password: "vb-password" })).status, 303);
  for (const p of ["/showthread.php?t=20", "/showthread.php?20-V-topic", "/threads/20-V-topic", "/forum/showthread.php?threadid=20"]) assert.equal((await guest.get(p)).location, `/topic/${vt.id}`, p);
  assert.equal((await guest.get("/showthread.php?p=31")).location, `/post/${vt.last_post_id}`); assert.equal((await guest.get("/member.php?u=12")).location, `/member/${vic.id}`);
});
