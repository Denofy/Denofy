/** Brings the members, forums, topics, posts and files of another forum here. All or nothing. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { Access } from "../access.ts";
import { fits, isFree, nameKey } from "../auth.ts";
import { config } from "../config.ts";
import { db, type Row } from "../db.ts";
import * as files from "../files.ts";
import { render } from "../forum.ts";
import { readImage } from "../images.ts";
import { textOf, withoutSpoilers } from "../markdown.ts";
import * as search from "../search.ts";
import { LEVELS } from "../forum-tree.ts";
import { MAX_LINES, MAX_SIGNATURE, signatureProblem } from "../signature.ts";
import { DAY, fmt } from "../util.ts";
import { sources, type Place, type Upload } from "./sources.ts";
import { Dump } from "./sql.ts";

export interface Options {
  kind: string; file: string; folder?: string;
  /** The profile pictures, if they aren't in the folder with the files. */
  pictures?: string;
  /** Show everything to everybody at once, except what is known to have been closed. Otherwise only the team sees the imported forums. */
  open?: boolean;
  /** Which forum, if there are several in the file. */
  prefix?: string;
  /** Do everything, and then take it back. */
  dryRun?: boolean;
  /** Old address. Links to it are kept relative, so they lead to the new place. */
  url?: string;
  log?: (line: string) => void;
}
export interface Report { members: number; matched: number; renamed: [from: string, to: string][]; noPassword: number; noEmail: number; forums: number; topics: number; posts: number; files: number; filesMissing: number; filesRefused: number; likes: number; failed: number; pictures: number; picturesMissing: number; polls: number; messages: number;
  /** Names of members whose email address belongs to another old member already. */
  sameEmail: string[];
  /** Forums that stay closed in spite of `open`. */
  closed: string[];
  /** Titles and the like that were too long. */
  cut: number }

const EMAIL = /^[\w.!#$%&'*+/=?^`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/i;
/** The same as for pictures that members choose themselves. */
const PICTURE_BYTES = 2_000_000, PICTURE_SIDE = 1024;
const TEMP = "importing-";

function freeName(wanted: string): string {
  let base = wanted.normalize("NFC").replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^[_-]+|_+$/g, "");
  base = [...base].slice(0, 24).join("").slice(0, 24);
  if (base.length < 3) base = `${base || "member"}_${base ? "x" : ""}`.padEnd(3, "x");
  if (!fits(base)) base = "member";
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base.slice(0, 23 - String(n).length)}_${n}`;
    if (isFree(name)) return name;
  }
}

export async function importForum(o: Options): Promise<Report> {
  const source = Object.hasOwn(sources, o.kind) ? sources[o.kind] : undefined, log = o.log ?? (() => {});
  if (!source) throw new Error(`Can't import from “${o.kind}”. Possible are ${Object.keys(sources).join(", ")}.`);
  if (db.get("SELECT 1 FROM old_ids WHERE source = ? LIMIT 1", o.kind)) throw new Error(`A forum from ${source.title} was already imported. Restore the backup from before to start over.`);
  const folders = [o.folder, o.pictures].map((f) => f ? realpathSync(f) : ""), made: Row[] = [];
  mkdirSync(config.dataDir, { recursive: true });
  // The old database with all its addresses and passwords. One that was killed couldn't tidy up
  for (const f of readdirSync(config.dataDir)) if (f.startsWith(TEMP)) rmSync(join(config.dataDir, f), { recursive: true, force: true });
  // Not in the folder for temporary files, which others can read, and which a container may not have
  const temp = mkdtempSync(join(config.dataDir, TEMP));
  try {
    const d = new Dump(join(temp, "old.db"), source.tables, source.rename);
    // SQLite sorts large tables in files, too
    d.db.exec(`PRAGMA temp_store_directory = '${config.dataDir.replaceAll("'", "''")}'`);
    log(`Reading ${o.file} …`);
    await d.load(o.file, source.core, (n) => log(`  ${fmt(n)} rows`), o.prefix);
    for (const [table, column] of source.indexes) d.index(table, column);
    let report: Report | undefined;
    const enough = new Error("Only a trial");
    try { db.slowly(() => db.tx(() => { report = transfer(o.kind, d, folders, o, log, made); if (o.dryRun) throw enough; })); } catch (e) {
      for (const f of made) files.discard(f);
      if (e !== enough) throw e;
    }
    d.db.close();
    return report!;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

function transfer(kind: string, d: Dump, [folder, pictures]: string[], o: Options, log: (s: string) => void, made: Row[]): Report {
  const source = sources[kind], now = Date.now();
  const r: Report = { members: 0, matched: 0, renamed: [], noPassword: 0, noEmail: 0, forums: 0, topics: 0, posts: 0, files: 0, filesMissing: 0, filesRefused: 0, likes: 0, failed: 0, pictures: 0, picturesMissing: 0, polls: 0, messages: 0, sameEmail: [], closed: [], cut: 0 };
  const remember = (what: string, old: string | number, id: number) => db.run("INSERT OR IGNORE INTO old_ids VALUES (?, ?, ?, ?)", kind, what, String(old), id);
  /** Some dates are missing, or 0000-00-00. */
  const past = (t: number, otherwise = now) => t > 0 ? Math.min(Math.trunc(t), now) : otherwise;
  const cut = (s: string, n: number) => {
    const all = [...s.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu, " ").trim()];
    if (all.length > n) r.cut++;
    return all.slice(0, n).join("");
  };

  /** The dump must not lead to other files on this computer. */
  const read = (below: string, path: string): Buffer | undefined => {
    try { const real = realpathSync(join(below, path)); return real.startsWith(below + sep) && statSync(real).isFile() ? readFileSync(real) : undefined; } catch { return undefined; }
  };
  const nothing = { file: () => "", post: () => undefined };
  /** Shorter and without pictures if need be, because signatures here are small. */
  const signature = (text: string): string => {
    const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, MAX_LINES).join("\n");
    for (const s of [text, lines(text), lines([...textOf(render(text).html)].slice(0, MAX_SIGNATURE).join("").replace(/[\\*_`[\]#>|~]/g, "\\$&")).slice(0, MAX_SIGNATURE).replace(/\\$/, "")]) if (!signatureProblem(s)) { if (s !== text) r.cut++; return s; }
    r.cut++;
    return "";
  };
  const picture = (id: number, paths: string[]) => {
    const data = [pictures, folder].filter(Boolean).flatMap((f) => paths.map((p) => () => read(f, p))).reduce<Buffer | undefined>((found, next) => found ?? next(), undefined);
    let x: ReturnType<typeof readImage> = null;
    try { x = data && data.length <= PICTURE_BYTES ? readImage(data) : null; } catch { /* a damaged one stays behind */ }
    if (!x || Math.max(x.width, x.height) > PICTURE_SIDE) { r.picturesMissing++; return; }
    db.run("INSERT INTO avatars VALUES (?, ?, ?)", id, x.mime, x.data);
    db.run("UPDATE users SET avatar_at = ? WHERE id = ?", now, id);
    r.pictures++;
  };

  // Members. Nobody gets team rights from the old forum.
  const users = new Map<number, number>(), names = new Map<number, string>(), joined = new Map<number, number>();
  /** Two old members can have the same address, such as a family. Only the first one gets it, or one would read the messages of the other. */
  const taken = new Set<string>();
  /** Accounts here with the same email. They only get private messages if both forums know that the address is really theirs. */
  const unsure = new Set<number>();
  for (const u of source.users(d)) {
    const email = u.email.trim().toLowerCase(), valid = EMAIL.test(email) && email.length <= 200, good = valid && !taken.has(email);
    const same = good ? db.get("SELECT id, username, email_verified_at FROM users WHERE email = ?", email) : undefined;
    let id: number = same?.id;
    if (good) taken.add(email);
    if (same) { r.matched++; names.set(u.id, same.username); if (!same.email_verified_at || !u.verified) unsure.add(u.id); }
    else {
      const name = freeName(u.name), created = past(u.created, past(u.seen));
      if (name !== u.name) r.renamed.push([u.name, name]);
      if (!u.pass) r.noPassword++;
      if (!valid) r.noEmail++; else if (!good) r.sameEmail.push(name);
      if (u.created > 0 || u.seen > 0) joined.set(u.id, created);
      names.set(u.id, name);
      const bio = (u.bio ?? "").trim(); if (bio.length > 1000) r.cut++;
      // Seen three days ago at the latest: whoever counts as active gets badges, and an email about them.
      // Without a hash we understand, no password fits until a new one is chosen.
      id = db.run(`INSERT INTO users (username, username_key, email, pass_hash, created_at, last_seen_at, email_verified_at, location, title, bio, banned_at, banned_until, ban_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        name, nameKey(name), good ? email : `no-address-${kind}-${u.id}`, u.pass || "none", created, Math.min(u.seen > 0 ? u.seen : created, now - 3 * DAY), good && u.verified ? created : null, cut(u.location ?? "", 60), cut(u.title ?? "", 40), bio.slice(0, 1000),
        u.banned ? now : null, u.banned ? u.bannedUntil || null : null, u.banned ? cut(u.reason ?? "", 500) : "").id;
      try { const s = u.signature?.(nothing).trim(); if (s) db.run("UPDATE users SET signature = ? WHERE id = ?", signature(s), id); } catch { /* then without */ }
      if (u.picture?.length) picture(id, u.picture);
      r.members++;
    }
    users.set(u.id, id);
    remember("member", u.id, id);
    remember("name", u.name.toLowerCase(), id);
  }
  log(`${fmt(r.members)} members`);
  let guest = 0;
  /** Stands for everybody who has no account any more, like a deleted member. */
  const former = () => guest ||= db.run("INSERT INTO users (username, username_key, email, pass_hash, created_at, last_seen_at, deleted_at) VALUES (?1, ?2, ?2, 'none', ?3, 0, ?3)", "Former member", `former member ${kind}`, now).id;

  // Forums. We have categories, and in them forums inside forums, see forum-tree.ts. Whatever is deeper moves up.
  const old = new Map<number, Place>(), places = new Map<number, { id: number; kind: string; depth: number; closed: boolean }>(), labels = new Map<number, number>();
  for (const p of source.places(d)) old.set(p.id, p);
  const addForum = (title: string, description: string, type: string, parent: number | null, position: number, closed = false) => {
    const id = db.run("INSERT INTO nodes (type, title, description, parent_id, position) VALUES (?, ?, ?, ?, ?)", type, cut(title, 80) || "Untitled", cut(description, 200), parent, position).id;
    if (type === "forum") {
      r.forums++;
      if (o.open && closed) r.closed.push(title);
      if (!o.open || closed) for (const g of db.all("SELECT id FROM groups WHERE is_staff = 0")) db.run("INSERT INTO permissions VALUES (?, ?, 0, 0, 0, 0)", id, g.id);
    }
    return id;
  };
  const place = (oldId: number, seen: number[] = []): { id: number; kind: string; depth: number; closed: boolean } | undefined => {
    const p = old.get(oldId), done = places.get(oldId);
    if (done || !p || p.kind === "label" || seen.includes(oldId)) return done;
    let up = p.parent ? place(p.parent, [...seen, oldId]) : undefined;
    const kind = p.kind === "category" && !up ? "category" : "forum", closed = !!p.closed || !!up?.closed;
    let above = p.parent;
    // 0: category, 1: forum, 2: forum in a forum, and so on
    while (up && up.depth >= LEVELS) { above = old.get(above)?.parent ?? 0; up = places.get(above); }
    const made = { id: addForum(p.title, p.description, kind, up?.id ?? null, p.position, closed), kind, depth: kind === "category" ? 0 : (up?.depth ?? 0) + 1, closed };
    places.set(oldId, made);
    remember("forum", oldId, made.id);
    if (p.slug) remember("slug", p.slug.toLowerCase(), made.id);
    return made;
  };
  const used = new Set<number>();
  for (const t of source.topics(d)) used.add(t.forum);
  for (const p of [...old.values()].sort((a, b) => a.position - b.position)) {
    if (p.kind === "label") { const name = cut(p.title, 30); labels.set(p.id, db.value("SELECT id FROM labels WHERE LOWER(name) = LOWER(?)", name) ?? db.run("INSERT INTO labels (name, color) VALUES (?, ?)", name, p.id % 6).id); }
    else if (p.id !== 0 || used.has(0)) place(p.id);
  }
  let spare = 0;
  /** For topics whose forum is gone, or which were in a category. */
  const other = () => spare ||= addForum("Other topics", "Topics whose forum no longer existed", "forum", null, 1_000_000);

  const topics = new Map<number, number>(), begun = new Map<number, number>(), solutions = new Map<number, number>();
  for (const t of source.topics(d)) {
    const p = places.get(t.forum), title = cut(t.title, 120).padEnd(3, "."), created = past(t.created, joined.get(t.user));
    const id = db.run("INSERT INTO topics (forum_id, user_id, title, created_at, last_post_at, pinned, locked, view_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      p?.kind === "forum" ? p.id : other(), users.get(t.user) ?? former(), title, created, created, t.pinned ? 1 : 0, t.locked ? 1 : 0, Math.max(0, Math.trunc(t.views) || 0)).id;
    topics.set(t.id, id); begun.set(t.id, created);
    if (t.solution) solutions.set(t.solution, id);
    for (const l of (t.labels ?? []).slice(0, 3)) if (labels.has(l)) db.run("INSERT OR IGNORE INTO topic_labels VALUES (?, ?)", id, labels.get(l)!);
    remember("topic", t.id, id);
  }
  log(`${fmt(r.forums)} forums, ${fmt(topics.size)} topics`);

  const uploads = new Map<number, Upload[]>();
  if (folder && source.uploads) for (const f of source.uploads(d)) { const l = uploads.get(f.post); if (l) l.push(f); else uploads.set(f.post, [f]); }
  const store = (f: Upload, owner: number): Row | undefined => {
    for (const p of f.paths) {
      const data = read(folder, p);
      if (!data) continue;
      const file = files.store(new Access(db.get("SELECT * FROM users WHERE id = ?", owner)!), f.name || "file", data, true);
      if (typeof file === "string") { r.filesRefused++; return undefined; }
      r.files++; made.push(file);
      return file;
    }
    r.filesMissing++;
    return undefined;
  };

  const posts = new Map<number, number>(), numbers = new Map<string, number>(), first = new Set<number>(), titles = new Map<number, string>(db.all("SELECT id, title FROM topics").map((t) => [t.id, t.title]));
  const base = o.url?.replace(/\/+$/, ""), member = (x: string) => names.get(Number(x));
  for (const p of source.posts(d)) {
    const topic = topics.get(p.topic);
    if (!topic) continue;
    const owner = users.get(p.user) ?? former(), mine = uploads.get(p.id) ?? [], stored = new Map<Upload, Row | undefined>();
    const markdown = (f: Upload) => { if (!stored.has(f)) stored.set(f, store(f, owner)); const s = stored.get(f); return s ? files.markdown(s, s.name) : f.name ? `(${f.name.replace(/[\[\]()\n]/g, "")})` : ""; };
    let body: string;
    try {
      body = p.text({ member, post: (x) => posts.get(Number(x)), topicPost: (t, n) => numbers.get(`${t}:${n}`), file: (x, name) => { const f = mine.find((f) => f.id === x && (!name || f.name === name)) ?? mine.find((f) => !!name && f.name === name) ?? mine.find((f) => f.id === x); return f ? markdown(f) : ""; } });
    } catch { r.failed++; body = ""; }
    const rest = mine.filter((f) => !stored.has(f)).map((f) => markdown(f)).filter((m) => m.includes("](/file/"));
    if (rest.length) body += `\n\n${rest.join("\n\n")}`;
    if (base) body = body.replaceAll(`](${base}/`, "](/");
    if (!users.has(p.user) && p.guest) body = `*Written by ${cut(p.guest, 50).replace(/[*_`\[\]\\]/g, "")}*\n\n${body}`;
    body ||= "(empty)";
    const html = render(body), created = past(p.created, begun.get(p.topic));
    const id = db.run("INSERT INTO posts (topic_id, user_id, body, html, created_at, edited_at, edited_by) VALUES (?, ?, ?, ?, ?, ?, ?)", topic, owner, body, html.html, created, p.edited > created ? past(p.edited) : null, p.edited > created ? owner : null).id;
    search.put(id, first.has(topic) ? "" : titles.get(topic)!, withoutSpoilers(body));
    first.add(topic);
    for (const f of new Set([...stored.values()].filter((x): x is Row => !!x))) db.run("INSERT INTO file_uses (file_id, post_id) VALUES (?, ?)", f.id, id);
    posts.set(p.id, id);
    if (p.number) numbers.set(`${p.topic}:${p.number}`, id);
    remember("post", p.id, id);
    if (solutions.has(p.id) && solutions.get(p.id) === topic) db.run("UPDATE topics SET solution_id = ? WHERE id = ?", id, topic);
    if (++r.posts % 10_000 === 0) log(`  ${fmt(r.posts)} posts`);
  }
  log(`${fmt(r.posts)} posts, ${fmt(r.files)} files`);

  for (const id of topics.values()) if (!first.has(id)) {
    db.run("DELETE FROM topics WHERE id = ?", id);
    db.run("DELETE FROM old_ids WHERE source = ? AND kind = 'topic' AND new_id = ?", kind, id);
  }
  r.topics = first.size;
  if (source.likes) for (const l of source.likes(d)) {
    const post = posts.get(l.post), user = users.get(l.user);
    if (post && user && db.value("SELECT user_id FROM posts WHERE id = ?", post) !== user) r.likes += db.run("INSERT OR IGNORE INTO reactions VALUES (?, ?, 'thanks', ?)", post, user, past(l.at)).changes;
  }
  if (source.polls) for (const p of source.polls(d)) {
    const topic = topics.get(p.topic), options = p.options.map((x) => ({ id: x.id, text: cut(x.text, 100) })).filter((x) => x.text);
    if (!topic || !first.has(topic) || options.length < 2 || db.get("SELECT 1 FROM polls WHERE topic_id = ?", topic)) continue;
    const most = Math.min(Math.max(0, Math.trunc(p.most) || 0), options.length), multi = most !== 1, ids = new Map<number, number>(), voted = new Map<number, number>();
    db.run("INSERT INTO polls (topic_id, question, multi, closes_at, most, change, names, later) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", topic, cut(p.question, 150) || titles.get(topic) || cut(db.value("SELECT title FROM topics WHERE id = ?", topic), 150),
      multi ? 1 : 0, p.closes > 0 ? Math.trunc(p.closes) : null, multi && most < options.length ? most : 0, p.change ? 1 : 0, p.names ? 1 : 0, p.later ? 1 : 0);
    for (const x of options) ids.set(x.id, db.run("INSERT INTO poll_options (topic_id, text) VALUES (?, ?)", topic, x.text).id);
    for (const v of p.votes) {
      const option = ids.get(v.option), user = users.get(v.user), n = user ? voted.get(user) ?? 0 : 0;
      if (option && user && (!most || n < most)) voted.set(user, n + db.run("INSERT OR IGNORE INTO poll_votes VALUES (?, ?)", option, user).changes);
    }
    r.polls++;
  }
  if (source.messages) {
    const talks = new Map<string, { id: number; members: Set<number>; last: number }>();
    for (const m of source.messages(d)) {
      const members = [...new Set(m.members.filter((u) => users.has(u) && !unsure.has(u)).map((u) => users.get(u)!))];
      if (!members.length) continue;
      let talk = talks.get(m.key), body: string;
      try { body = m.text({ member, file: (_, name) => name ? `(${name.replace(/[\[\]()\n]/g, "")})` : "", post: (x) => posts.get(Number(x)) }); } catch { r.failed++; body = ""; }
      if (base) body = body.replaceAll(`](${base}/`, "](/");
      if (!users.has(m.user) && m.guest) body = `*Written by ${cut(m.guest, 50).replace(/[*_`\[\]\\]/g, "")}*\n\n${body}`;
      body ||= "(empty)";
      const html = render(body).html;
      if (!talk) talks.set(m.key, talk = { id: db.run("INSERT INTO conversations (title) VALUES (?)", cut(m.title, 120) || "Untitled").id, members: new Set(), last: 0 });
      const id = db.run("INSERT INTO messages (conversation_id, user_id, html, body, words, created_at) VALUES (?, ?, ?, ?, ?, ?)", talk.id, users.get(m.user) ?? former(), html, body, search.lineFor(textOf(html)), past(m.created)).id;
      // Whoever doesn't have the messages before, or threw them away, starts with this one.
      for (const u of members) if (!talk.members.has(u)) { talk.members.add(u); db.run("INSERT INTO conversation_members (conversation_id, user_id, since_id) VALUES (?, ?, ?)", talk.id, u, talk.last ? id : 0); }
      talk.last = id;
      if (++r.messages % 10_000 === 0) log(`  ${fmt(r.messages)} private messages`);
    }
    // They count as read, and nobody gets an email about them.
    for (const t of talks.values()) { db.run("UPDATE conversations SET last_message_id = ? WHERE id = ?", t.last, t.id); db.run("UPDATE conversation_members SET last_read_id = ?1, mailed_id = ?1 WHERE conversation_id = ?2", t.last, t.id); }
    log(`${fmt(r.messages)} private messages`);
  }
  recount();
  // Everything old counts as read, or thousands of topics would be new for everybody.
  db.run("UPDATE users SET read_all_id = (SELECT COALESCE(MAX(id), 0) FROM posts)");
  return r;
}

/** Calculates everything that is only stored to be faster. */
export function recount() {
  db.slowly(() => db.tx(() => {
    // After an import PostgreSQL knows nothing about the new rows, and would go through all posts for every topic. MySQL counts by itself, and there this would end the transaction.
    if (db.kind === "postgres") db.run("ANALYZE users, nodes, topics, posts");
    db.run("UPDATE topics SET first_post_id = COALESCE((SELECT MIN(id) FROM posts WHERE topic_id = topics.id AND deleted_at IS NULL), first_post_id)");
    db.run(`UPDATE topics SET last_post_id = (SELECT MAX(p.id) FROM posts p WHERE p.topic_id = topics.id AND (p.deleted_at IS NULL OR p.id = topics.first_post_id)),
      reply_count = (SELECT COUNT(*) FROM posts p WHERE p.topic_id = topics.id AND p.deleted_at IS NULL AND p.id <> topics.first_post_id)`);
    db.run("UPDATE topics SET last_post_at = COALESCE((SELECT created_at FROM posts WHERE id = last_post_id), last_post_at), last_user_id = (SELECT user_id FROM posts WHERE id = last_post_id)");
    db.run(`UPDATE nodes SET topic_count = (SELECT COUNT(*) FROM topics WHERE forum_id = nodes.id AND deleted_at IS NULL), post_count = (SELECT COALESCE(SUM(reply_count + 1), 0) FROM topics WHERE forum_id = nodes.id AND deleted_at IS NULL),
      last_topic_id = (SELECT id FROM topics WHERE forum_id = nodes.id AND deleted_at IS NULL ORDER BY last_post_id DESC LIMIT 1)`);
    db.run(`UPDATE users SET post_count = COALESCE((SELECT COUNT(*) FROM posts p JOIN topics t ON t.id = p.topic_id WHERE p.user_id = users.id AND p.deleted_at IS NULL AND t.deleted_at IS NULL), 0)`);
    db.run("UPDATE topics SET vote_count = (SELECT COUNT(*) FROM topic_votes WHERE topic_id = topics.id)");
  }));
}
