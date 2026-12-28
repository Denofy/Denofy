/**
 * Comments of the forum below the articles of another website. An article gets a topic with its first comment, not before, so nobody can fill the
 * forum by opening pages. Below the article stands only what guests may read, and writing happens in the forum.
 */
import { Access } from "./access.ts";
import { config } from "./config.ts";
import { db, type Row } from "./db.ts";
import * as F from "./forum.ts";
import { HttpError } from "./http.ts";
import { inLanguage, tr } from "./i18n.ts";
import { whyNot as noTopics } from "./incoming.ts";
import { describe, fetchPage } from "./links.ts";
import * as P from "./posting.ts";
import { guest } from "./seo.ts";
import { settings } from "./settings.ts";
import { sha256 } from "./util.ts";

/** The websites that may show comments, as origins such as https://blog.example. */
export const sites = (): string[] => settings().articleSites.split("\n").filter(Boolean);
/** One per line, with or without a path behind. Throws at the first that isn't one. */
export function readSites(text: string): string[] {
  return [...new Set(text.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 50).map((x) => {
    const u = URL.canParse(x) ? new URL(x) : undefined;
    if (!u || !(u.protocol === "https:" || (u.protocol === "http:" && config.privateNetwork)) || u.username || !/^[\w.:[\]-]+$/.test(u.host)) throw new HttpError(422, tr`This is not the address of a website: ${x.slice(0, 200)}`);
    return u.origin;
  }))];
}
export const isOn = () => sites().length > 0 && !!Number(settings().articleForum);
const from = () => ({ forum_id: Number(settings().articleForum), user_id: Number(settings().articleUser) });
/** Why it wouldn't work with this forum and this account, or an empty string. */
export const whyNot = (f: { forum_id: number; user_id: number }): string => noTopics(f) || (F.isPrivate(f.forum_id) || !guest().can("view", f.forum_id) ? "Choose a forum that guests can read. Otherwise nobody would see the comments." : "");

/** The address without what only says where a visitor came from. Nothing if the website isn't one of ours. */
export function clean(address: string): string {
  if (address.length > 1500 || !URL.canParse(address)) return "";
  const u = new URL(address);
  if (!sites().includes(u.origin) || u.username || u.password) return "";
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (/^(utm_\w+|fbclid|gclid|msclkid|mc_[ce]id)$/i.test(k)) u.searchParams.delete(k);
  return u.href;
}
/** The topic of an article, also after it was put together with another one. */
export function topicFor(address: string): Row | undefined {
  let t = db.get("SELECT t.* FROM articles a JOIN topics t ON t.id = a.topic_id WHERE a.address_hash = ?", sha256(address));
  for (let i = 0; t?.merged_into && i < 5; i++) t = db.get("SELECT * FROM topics WHERE id = ?", t.merged_into);
  return t;
}

export const SHOWN = 50;
/** What everybody may read: the newest comments, the oldest of them first. Nothing if guests can't see the topic. */
export function comments(address: string): { topic?: Row; total: number; list: Row[]; closed: boolean } {
  const t = topicFor(address), a = guest();
  if (!t) return { total: 0, list: [], closed: false };
  if (t.deleted_at || !a.can("view", t.forum_id) || !a.sees(t)) return { total: 0, list: [], closed: true };
  const where = "p.topic_id = ? AND p.id <> ? AND p.deleted_at IS NULL AND p.pending = 0";
  const list = db.all(`SELECT p.id, p.html, p.created_at, p.user_id, u.username, u.avatar_at, u.deleted_at gone FROM posts p JOIN users u ON u.id = p.user_id WHERE ${where} ORDER BY p.id DESC LIMIT ${SHOWN}`, t.id, t.first_post_id).reverse();
  return { topic: t, total: Number(db.value(`SELECT COUNT(*) FROM posts p WHERE ${where}`, t.id, t.first_post_id)), list, closed: !!t.locked || !!t.comments_off };
}

const canonical = (page: string): string => {
  for (const [tag] of page.slice(0, 500_000).matchAll(/<link\s[^>]{1,2000}>/gi)) if (/\srel\s*=\s*["']?canonical\b/i.test(tag)) return (/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)?.slice(1).find(Boolean) ?? "").replaceAll("&amp;", "&");
  return "";
};
const escaped = (s: string) => s.replace(/[\\`*_{}[\]<>()#+!|~@:-]/g, "\\$&");
/** Writes the first comment, and the topic with it. Only for a member who may reply there. The article is read first, so there is a topic only for pages that exist. */
export async function begin(a: Access, given: string, body: string): Promise<{ topic: Row; pending: boolean; postId: number }> {
  const f = from(), wrong = whyNot(f);
  if (wrong) throw new HttpError(422, "Comments can't be written at the moment. Tell the administrators.");
  let address = given, page = "";
  if (!topicFor(address)) {
    try { page = await fetchPage(address, config.privateNetwork ? { allowed: () => true, ports: ["", "80", "443", new URL(address).port] } : { ports: ["", "80", "443", new URL(address).port] }); } catch { throw new HttpError(422, "The article can't be read at the moment. Try again later."); }
    // The same article under several addresses gets one topic
    const main = canonical(page);
    address = clean(main && URL.canParse(main, address) ? new URL(main, address).href : "") || address;
  }
  let t = topicFor(address);
  const at = t ?? { id: 0, forum_id: f.forum_id, user_id: f.user_id, first_post_id: 0 }, error = P.mayReply(a, at) ? P.replyProblem(a, at, body) : P.whyNoReply(a, at) ?? "You can't write in this forum.";
  if (error) throw new HttpError(422, error);
  P.throttle(a);
  const pending = F.needsApproval(a, at.forum_id, body);
  t ??= inLanguage(settings().language, () => {
    const x = describe(page), u = new URL(address), title = x.title || decodeURI(u.pathname).replace(/^\/|\/$/g, "") || u.host, link = address.replace(/[()\s<>"]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    return db.tx(() => {
      const id = F.createTopic(f.forum_id, f.user_id, (title.length > 120 ? title.slice(0, 119).trimEnd().toWellFormed() + "…" : title).padEnd(3, "."), [x.description && `> ${escaped(x.description)}`, `[${tr("Read the article")}](${link})`].filter(Boolean).join("\n\n"));
      db.run("INSERT INTO articles (address_hash, address, topic_id, created_at) VALUES (?, ?, ?, ?)", sha256(address), address, id, Date.now());
      return db.get("SELECT * FROM topics WHERE id = ?", id)!;
    });
  });
  return { topic: t, pending, postId: F.createReply(t, a.user!.id, body, pending) };
}
