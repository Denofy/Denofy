/** Leads addresses of the forum software used before to the same content here. Only asked when a page doesn't exist. */
import { db } from "./db.ts";

/** Browsers send umlauts in addresses as codes, but the old names are stored as they are written. */
const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const find = (sources: string, kind: string, old: string | null | undefined): number =>
  old ? db.value(`SELECT new_id FROM old_ids WHERE source IN (${sources.split(" ").map((s) => `'${s}'`).join()}) AND kind = ? AND old_id = ? LIMIT 1`, kind, decoded(old).toLowerCase()) ?? 0 : 0;

/** Returns only numbers, no titles: whether somebody may see the page is decided there. */
export function newPlace(path: string, query: URLSearchParams): string {
  const to = (s: string, kind: string, old: string | null | undefined) => { const id = find(s, kind, old); return id ? `/${kind === "name" ? "member" : kind === "slug" ? "forum" : kind}/${id}` : ""; };
  // XenForo without rewritten addresses: index.php?threads/title.12/
  if (/\/index\.php$/.test(path)) { const inner = [...query.keys()][0] ?? ""; if (/^(threads|posts|forums|members)\//.test(inner)) path = `/${inner}`; }
  let m: RegExpExecArray | null;
  const q = (k: string) => query.get(k);
  if (/\/viewtopic\.php$/.test(path)) return to("phpbb", "post", q("p")) || to("phpbb", "topic", q("t"));
  if (/\/viewforum\.php$/.test(path)) return to("phpbb", "forum", q("f"));
  if (/\/memberlist\.php$/.test(path)) return to("phpbb", "member", q("u"));
  // vBulletin: showthread.php?t=12, showthread.php?12-title, threads/12-title
  const first = /^(\d+)(?:-|$)/.exec([...query.keys()][0] ?? "")?.[1];
  if (/\/show(?:thread|post)\.php$/.test(path)) { const id = to("vbulletin", "post", q("p") ?? q("postid")) || to("vbulletin", "topic", q("t") ?? q("threadid") ?? first); if (id) return id; }
  if (/\/forumdisplay\.php$/.test(path)) { const id = to("vbulletin", "forum", q("f") ?? q("forumid") ?? first); if (id) return id; }
  if (/\/member\.php$/.test(path)) { const id = to("vbulletin", "member", q("u") ?? q("userid") ?? first); if (id) return id; }
  if ((m = /\/(threads|forums|members)\/(\d+)-[^/]*(?:\/.*)?$/.exec(path))) { const id = to("vbulletin", { threads: "topic", forums: "forum", members: "member" }[m[1]]!, m[2]); if (id) return id; }
  // SMF: index.php?topic=12.msg34#msg34, index.php?board=3.0, index.php?action=profile;u=5
  if (/\/(?:index\.php)?$/.test(path)) {
    const all = [...query].map(([k, v]) => `${k}=${v}`).join(";");
    if ((m = /(?:^|;)topic=(\d+)(?:\.(?:msg(\d+))?)?/.exec(all))) return to("smf", "post", m[2]) || to("smf", "topic", m[1]);
    if ((m = /(?:^|;)board=(\d+)/.exec(all))) return to("smf", "forum", m[1]);
    if (/(?:^|;)action=profile(?:;|$)/.test(all) && (m = /(?:^|;)u=(\d+)/.exec(all))) return to("smf", "member", m[1]);
  }
  // WoltLab: thread/12-title/?postID=34, also as index.php?thread/12-title/&postID=34
  if ((m = /\/(thread|board|user)\/(\d+)(?:-[^/]*)?\/?$/.exec(/\/(?:index\.php)?$/.test(path) && /^(thread|board|user)\/\d+/.test([...query.keys()][0] ?? "") ? `/${[...query.keys()][0]}` : path))) return to("woltlab", "post", q("postID")) || to("woltlab", { thread: "topic", board: "forum", user: "member" }[m[1]]!, m[2]);
  if (/\/showthread\.php$/.test(path)) return to("mybb", "post", q("pid")) || to("mybb", "topic", q("tid"));
  if (/\/forumdisplay\.php$/.test(path)) return to("mybb", "forum", q("fid"));
  if (/\/member\.php$/.test(path)) return to("mybb", "member", q("uid"));
  if ((m = /\/(thread|forum|user)-(\d+)(?:-page-\d+)?(?:-post-(\d+))?\.html$/.exec(path))) return to("mybb", "post", m[3]) || to("mybb", { thread: "topic", forum: "forum", user: "member" }[m[1]]!, m[2]);
  if ((m = /\/threads\/(?:[^/]*\.)?(\d+)(?:\/(?:page-\d+)?(?:post-(\d+))?)?\/?$/.exec(path))) return to("xenforo", "post", m[2]) || to("xenforo", "topic", m[1]);
  if ((m = /\/posts\/(\d+)\/?$/.exec(path))) return to("xenforo", "post", m[1]);
  if ((m = /\/(forums|members)\/(?:[^/]*\.)?(\d+)(?:\/.*)?$/.exec(path))) return to("xenforo", m[1] === "forums" ? "forum" : "member", m[2]);
  if ((m = /\/d\/(\d+)(?:-[^/]*)?(?:\/\d+)?\/?$/.exec(path))) return to("flarum", "topic", m[1]);
  if ((m = /\/t\/(?:[^/]+\/)?(\d+)(?:\/\d+)?\/?$/.exec(path)) && find("discourse", "topic", m[1])) return to("discourse", "topic", m[1]);
  if ((m = /\/t\/([^/]+)\/?$/.exec(path))) return to("flarum", "slug", m[1]);
  if ((m = /\/p\/(\d+)(?:\/\d+)?\/?$/.exec(path))) return to("discourse", "post", m[1]);
  if ((m = /\/c\/.*?\/(\d+)\/?$/.exec(path))) return to("discourse", "forum", m[1]);
  if ((m = /\/c\/(?:[^/]+\/)?([^/]+)\/?$/.exec(path))) return to("discourse", "slug", m[1]);
  if ((m = /\/u\/([^/]+)(?:\/.*)?$/.exec(path))) return to("flarum discourse", "name", m[1]);
  return "";
}
