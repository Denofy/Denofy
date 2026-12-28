/**
 * Plugins and themes: a catalogue that members fill themselves. Uploading something opens a topic in the forum that fits.
 * This extension comes with Denofy and is tested and updated together with it. That is why it may use more of src/ than docs/EXTENSIONS.md promises to others.
 */
import * as X from "../../src/attached.ts";
import { db, type Row } from "../../src/db.ts";
import { HttpError, tr, type Ctx, type Extension } from "../../src/extension.ts";
import * as files from "../../src/files.ts";
import * as F from "../../src/forum.ts";
import { safePath, type Form } from "../../src/http.ts";
import { logError } from "../../src/errors.ts";
import { inLanguage } from "../../src/i18n.ts";
import * as P from "../../src/posting.ts";
import { readAttached, readStars, refuseLoad } from "../../src/routes/attached.ts";
import { WAITING } from "../../src/routes/forums.ts";
import { fileOf } from "../../src/routes/writing.ts";
import { settings } from "../../src/settings.ts";
import { storeTheme } from "../../src/themes.ts";
import { adminPage } from "../../src/views/admin.ts";
import { readPackage, type Kind, type Package } from "./package.ts";
import * as S from "./store.ts";
import * as V from "./views.ts";

const KINDS = ["plugin", "theme"] as const;
const OPTION: Record<Kind, string> = { plugin: "plugins", theme: "themes" };
const gone = () => new HttpError(404, "This entry doesn't exist, or you're not allowed to see it.");

export default {
  setup(api) {
    api.tables(S.TABLES);
    // Not awaited: reading many files may take longer than an extension has to start
    void S.catchUp().catch((e) => logError("extension plugin-page, older versions", e));
    api.settings([
      { name: "plugins", label: "Forum for plugins", type: "forum", value: "0", hint: "Every plugin gets a topic here. Who may start topics and attach files there may also upload plugins." },
      { name: "themes", label: "Forum for themes", type: "forum", value: "0", hint: "The same for themes. It can be the same forum." },
      { name: "review", label: "Look at new plugins and versions before others see them", type: "yesno", value: "0", hint: "They then wait under Moderation. Plugins have full access to the servers they are installed on." },
      { name: "intro", label: "Text at the top of the page", type: "long", max: 1000, value: "" },
    ]);
    api.style("page.css"); api.script("page.js");
    api.nav("/plugins", "Plugins and themes"); api.admin("/admin/plugins", "Plugins and themes");

    /* ---------- Where topics open ---------- */

    const forumFor = (c: Ctx, kind: Kind): Row | undefined => { const n = c.access.nodes.get(Number(api.option(OPTION[kind]))); return n?.type === "forum" && ["", "downloads"].includes(n.kind) ? n : undefined; };
    const mayUpload = (c: Ctx, forum: Row) => !!c.user && c.access.can("topic", forum.id) && c.access.fine("attach", forum.id) && c.access.fileMb > 0;
    const ways = (c: Ctx): V.Way[] => KINDS.flatMap((kind) => { const forum = forumFor(c, kind); return forum && mayUpload(c, forum) ? [{ kind, forum }] : []; });

    const entry = (c: Ctx): Row => { const a = S.byId(c.id); if (!a || !S.maySee(c, a)) throw gone(); return a; };
    const managed = (c: Ctx, a = entry(c)): Row => { c.needConfirmed(); if (!S.mayManage(c, a)) throw new HttpError(403, "You don't have permission to do that."); return a; };

    /* ---------- Looking around ---------- */

    api.get("/plugins", (c) => c.html(V.catalogue(c, { kind: KINDS.find((k) => k === c.q("kind")) ?? "", q: (c.q("q") || c.q("f")).slice(0, 60), sort: S.SORTS.slice(1).includes(c.q("sort")) ? c.q("sort") : "" }, ways(c), KINDS.every((k) => forumFor(c, k)), api.option("intro"))));
    // For other forums, see src/catalogue.ts there. Only what everybody may see, whoever asks
    api.get("/plugins/list.json", (c) => {
      const all = S.list(c, {}, 1000).list.flatMap((a) => {
        const v = S.current(S.versions(a)), open = v?.file && files.mayOpen(c.access, v.file);
        return v ? [{ kind: a.kind, id: a.folder, name: a.title, summary: a.summary, author: a.username, version: v.name, url: S.href(a), ...(a.kind === "theme" && open ? { file: files.href(v.file!) } : {}) }] : [];
      });
      const r = c.json({ denofy: 1, items: all });
      r.headers["Cache-Control"] = c.user ? "private, no-store" : "public, max-age=600";
      return r;
    });
    api.get("/plugins/:id", (c) => { const a = entry(c); S.countView(c, a); return c.html(V.detail(c, a)); });
    api.on("file.downloaded", ({ postId }) => S.countDownload(postId));
    api.block("topic.top", (c, { topic }) => { const a = S.byId(topic.id); return a && S.maySee(c, a) && c.access.nodes.get(topic.forum_id)?.kind !== "downloads" && V.banner(c, a); });
    api.block("forum.top", (c, { forum }) => { const here = KINDS.filter((k) => forumFor(c, k)?.id === forum.id); return here.length > 0 && V.invite({ kind: here.length === 1 ? here[0] : undefined }, mayUpload(c, forum)); });
    api.block("member.bottom", (c, { member }) => { const { list } = S.list(c, { by: member.id }, 6); return list.length > 0 && V.memberList(list); });

    /* ---------- Uploading, step 1: the file ---------- */

    const targetOf = (c: Ctx, id: string) => { const a = /^\d{1,15}$/.test(id) ? S.byId(Number(id)) : undefined; return a && S.maySee(c, a) && S.mayManage(c, a) ? a : undefined; };
    const waysFor = (c: Ctx, target?: Row): V.Way[] => target ? [{ kind: target.kind, forum: c.access.nodes.get(target.forum_id)! }] : ways(c);
    /** Which entry a file belongs to. Every name exists once, so that nobody passes off something else under a known one. */
    function belongs(c: Ctx, p: Package, target?: Row): { target?: Row; forum: Row } {
      if (target && (p.kind !== target.kind || p.slug !== target.folder)) throw new HttpError(422, tr`This file contains “${p.slug}”, but this entry is about “${target.folder}”.`);
      const old = target ?? S.named(p.kind, p.slug);
      // Moderators may add versions to the entries of others, but have to choose the entry for that
      if (old && !target && !S.isMine(c, old)) throw new HttpError(422, tr`Somebody else already shares “${p.slug}” here. Give yours another name.`);
      if (old && !S.mayManage(c, old)) throw new HttpError(422, tr`You already share “${p.slug}” here, but can't add versions at the moment.`);
      const forum = old ? c.access.nodes.get(old.forum_id) : forumFor(c, p.kind);
      if (!forum || (!old && !mayUpload(c, forum))) throw new HttpError(422, p.kind === "theme" ? "Themes can't be uploaded here at the moment." : "Plugins can't be uploaded here at the moment.");
      return { target: old, forum };
    }
    // The address of the first version of this page
    api.get("/plugins/:id/version", (c) => c.redirect(`/plugins/new?for=${managed(c).id}`));
    api.get("/plugins/new", (c) => { c.needConfirmed(); const target = targetOf(c, c.q("for")); return c.html(V.uploadPage(c, waysFor(c, target), target)); });
    api.post("/plugins/new", async (c) => {
      const u = c.needConfirmed(), script = !!c.req.headers.accept?.includes("application/json"), target = targetOf(c, c.q("for")), open = waysFor(c, target);
      const data = await c.raw(c.access.fileMb * files.MB + 20_000);
      const stop = (error: string, status = 422) => script ? c.json({ error: tr(error) }, status) : c.html(V.uploadPage(c, open, target, error), status);
      if (!open.length) return stop("You can't upload plugins or themes at the moment.", 403);
      if (files.uploads.blocked(String(u.id))) return stop("You've uploaded a lot in the last hour. Try again later.", 429);
      files.uploads.hit(String(u.id));
      const file = script ? { name: c.q("name"), data } : fileOf(data, String(c.req.headers["content-type"] ?? ""));
      if (!file) return stop("Choose a file.");
      let p: Package;
      try { p = readPackage(file); belongs(c, p, target); } catch (e) { if (e instanceof HttpError && e.status === 422) return stop(e.message); throw e; }
      // Nothing uses the file yet. If it stays that way, the forum deletes it after a week
      const f = files.store(c.access, p.file.name, p.file.data, false, undefined, ["zip", "json"]);
      if (typeof f === "string") return stop(f);
      const to = `/plugins/check/${f.key}${target ? `?for=${target.id}` : ""}`;
      return script ? c.json({ to }) : c.redirect(to);
    });

    /* ---------- Step 2: what it is, and publishing ---------- */

    async function waiting(c: Ctx): Promise<{ f: Row; p: Package }> {
      const u = c.needConfirmed(), f = files.byKey(c.params.key);
      if (!f || f.user_id !== u.id || db.get("SELECT 1 FROM file_uses WHERE file_id = ?", f.id)) throw new HttpError(404, "This file was published already, or it is gone. Upload it again.");
      const data = await files.read(f);
      if (!data) throw new HttpError(404, "This file is missing on the server.");
      return { f, p: readPackage({ name: f.name, data }) };
    }
    const pictures = (f: Form): S.Picture[] => (readAttached("gallery", f)?.items ?? []).slice(0, V.MAX_PICTURES).flatMap((i) => { const x = files.byKey(i.key); return x && files.isImage(x) && !x.big_id ? [{ key: x.key, ext: x.ext, note: i.note }] : []; });
    const typed = (f: Form): V.Entry => ({ title: f.str("title", 120), summary: f.str("summary", 200), version: f.str("version", 100), body: f.text("body"), pictures: pictures(f) });
    const topicProblem = (c: Ctx, forum: number, v: V.Entry, full: string) => !v.summary ? "Say in one sentence what it is." : P.topicProblem(c.access, { forum, title: v.title, body: full, summary: v.summary, labels: [], answers: [], question: "", options: [], attached: undefined }, full, []);
    const held = (c: Ctx, forum: number, kind: Kind, text: string) => F.needsApproval(c.access, forum, text) || (kind === "plugin" && api.option("review") === "1" && !c.access.can("free", forum));

    api.get("/plugins/check/:key", async (c) => {
      const { f, p } = await waiting(c), b = belongs(c, p, targetOf(c, c.q("for")));
      return c.html(V.checkPage(c, p, f, b.forum, { title: p.name, summary: p.description.slice(0, 200), version: p.version, body: "", pictures: [] }, b.target));
    });
    api.post("/plugins/check/:key", async (c) => {
      const { f, p } = await waiting(c), sent = await c.form(), b = belongs(c, p, targetOf(c, c.q("for"))), v = typed(sent), attached: X.Attached = { items: [{ key: f.key, note: "" }], version: { name: v.version, link: "" } };
      const again = (error: string) => c.html(V.checkPage(c, p, f, b.forum, v, b.target, error), 422);
      if (b.target) {
        const t = S.topicOf(b.target), error = P.versionProblem(c.access, t, v.body, attached);
        if (error) return again(error);
        P.throttle(c.access);
        const pending = held(c, t.forum_id, p.kind, `${v.body} ${v.version}`);
        db.tx(() => {
          const post = F.createReply(t, c.user!.id, v.body, pending, attached);
          S.addVersion(b.target!.id, post, p.facts);
          if (!pending) db.run("UPDATE shared_packages SET homepage = ? WHERE topic_id = ?", S.site(p.homepage), b.target!.id);
        });
        return c.redirect(S.href(b.target), pending ? WAITING : "The new version is published.");
      }
      const full = S.join(v.body, v.pictures), error = F.checkBody(v.body) || topicProblem(c, b.forum.id, v, full) || P.attachedProblem(c.access, b.forum.id, "downloads", attached);
      if (error) return again(error);
      P.throttle(c.access);
      const pending = held(c, b.forum.id, p.kind, `${v.title} ${v.summary} ${full}`);
      const id = db.tx(() => {
        const id = F.createTopic(b.forum.id, c.user!.id, v.title, full, { pending, attached });
        S.add(id, { kind: p.kind, folder: p.slug, summary: v.summary, homepage: p.homepage });
        S.addVersion(id, db.value("SELECT first_post_id FROM topics WHERE id = ?", id), p.facts);
        return id;
      });
      return c.redirect(S.href(S.byId(id)!), pending ? WAITING : tr`Online! The topic in “${b.forum.title}” is open, too.`);
    });

    /* ---------- Managing ---------- */

    const post = (a: Row): Row => db.get("SELECT * FROM posts WHERE id = ?", a.first_post_id)!;
    api.get("/plugins/mine", (c) => { c.need(); return c.html(V.minePage(c, V.rangeOf(c))); });
    api.get("/plugins/:id/edit", (c) => { const a = managed(c), { text, pictures } = S.split(post(a).body); return c.html(V.editPage(c, a, { title: a.title, summary: a.summary, version: "", body: text, pictures })); });
    api.post("/plugins/:id/edit", async (c) => {
      const a = managed(c), p = post(a), v = typed(await c.form()), full = S.join(v.body, v.pictures);
      const error = !v.summary ? "Say in one sentence what it is." : F.checkBody(v.body) || P.editProblem(c.access, p, S.topicOf(a), v.title, full, [], { summary: v.summary });
      if (error) return c.html(V.editPage(c, a, v, error), 422);
      db.tx(() => { F.editPost(p, S.topicOf(a), c.user!.id, full, v.title); db.run("UPDATE shared_packages SET summary = ? WHERE topic_id = ?", v.summary, a.id); });
      return c.redirect(S.href(S.byId(a.id)!), "Saved.");
    });
    api.post("/plugins/:id/state", async (c) => {
      const a = managed(c), f = await c.form(), hide = f.str("hidden") === "1", team = S.isTeam(c, a) && !S.isMine(c, a);
      if (a.hidden === 2 && !S.isTeam(c, a)) throw new HttpError(403, "The team took this offline.");
      db.run("UPDATE shared_packages SET hidden = ?, featured = CASE WHEN ? THEN 0 ELSE featured END WHERE topic_id = ?", hide ? team ? 2 : 1 : 0, hide ? 1 : 0, a.id);
      if (team) F.logAction(c.user!.id, hide ? "Upload taken offline" : "Upload put online", a.title, S.href(a), a.forum_id);
      return c.redirect(f.str("back") ? safePath(f.str("back")) : S.href(a), hide ? "Offline. The topic stays, so that questions keep their answers." : "Online again.");
    });
    api.post("/plugins/:id/withdraw", async (c) => {
      const a = managed(c), id = (await c.form()).int("version"), v = S.versions(a).find((x) => x.post_id === id);
      if (!v?.file) throw gone();
      files.remove(v.file);
      if (!S.isMine(c, a)) F.logAction(c.user!.id, "Version withdrawn", `${a.title} ${v.name}`, S.href(a), a.forum_id);
      return c.redirect(S.href(a), "The version was withdrawn.");
    });
    api.post("/plugins/:id/rate", async (c) => {
      const a = entry(c); c.needConfirmed();
      if (!S.mayRate(c, a)) throw new HttpError(403, "You can rate it once, and not your own.");
      const f = await c.form(), body = f.text("body"), given = readStars(f), t = S.topicOf(a), error = !given ? "Choose how many stars you give." : P.replyProblem(c.access, t, body);
      if (error) return c.html(V.detail(c, a, error, body), 422);
      P.throttle(c.access);
      const pending = F.needsApproval(c.access, t.forum_id, body);
      F.createReply(t, c.user!.id, body, pending, { stars: given });
      return c.redirect(`${S.href(a)}#ratings`, pending ? WAITING : "Thanks for your rating!");
    });

    /* ---------- Statistics ---------- */

    const counted = (c: Ctx) => { const a = entry(c); c.need(); if (!S.isMine(c, a) && !S.isTeam(c, a)) throw new HttpError(403, "You don't have permission to do that."); return a; };
    api.get("/plugins/:id/stats", (c) => c.html(V.statsPage(c, counted(c), V.rangeOf(c))));
    api.get("/plugins/:id/stats.csv", (c) => {
      const a = counted(c), rows = S.daily(a.id, S.numbers(V.rangeOf(c), [a.id]).edges[0]);
      return { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="${a.folder}-statistics.csv"` }, body: ["day,visits,downloads", ...rows.map((r) => `${r.day},${r.views},${r.downloads}`)].join("\r\n") + "\r\n" };
    });

    /* ---------- For administrators ---------- */

    /** Themes contain no programs, so a click is enough. Plugins do, and have to be put on the server by somebody who can judge them. */
    api.post("/plugins/:id/install", async (c) => {
      const a = entry(c), me = c.needAdmin(["looks"]), file = S.current(S.versions(a))?.file;
      if (a.kind !== "theme" || !file) throw gone();
      refuseLoad(c, S.topicOf(a));
      const data = await files.read(file);
      if (!data) throw new HttpError(404, "This file is missing on the server.");
      try { storeTheme(JSON.parse(data.toString("utf8"))); } catch (e) { throw new HttpError(422, (e as Error).message); }
      if (!S.isMine(c, a)) X.countFile(file, String(me.id));
      F.logAction(me.id, "Theme added", a.title, "/admin/themes");
      return c.redirect("/admin/themes", "The theme is here now. Try it out before you use it.");
    });
    api.get("/admin/plugins", (c) => { c.needAdmin(); return c.html(adminPage(c, "Plugins and themes", V.adminBody(c, V.rangeOf(c), { plugin: forumFor(c, "plugin"), theme: forumFor(c, "theme") }, c.q("q").slice(0, 60)))); });
    api.post("/admin/plugins/forums", (c) => {
      const me = c.needAdmin();
      db.tx(() => { for (const kind of KINDS) {
        if (forumFor(c, kind)) continue;
        const [title, text] = inLanguage(settings().language, () => kind === "theme" ? [tr("Themes"), tr("New looks for Denofy, with questions and ideas")] : [tr("Plugins"), tr("New functions for Denofy, with questions and ideas")]);
        const position = Number(db.value("SELECT COALESCE(MAX(position), 0) + 10 FROM nodes")), id = db.run("INSERT INTO nodes (type, title, description, position, icon) VALUES ('forum', ?, ?, ?, ?)", title, text, position, kind === "theme" ? "palette" : "plug").id;
        api.save(OPTION[kind], String(id));
        F.logAction(me.id, "Forum created", title, `/admin/forums/${id}`);
      } });
      return c.redirect("/admin/plugins", "Everything is ready. Members can upload now.");
    });
    api.post("/admin/plugins/:id/feature", async (c) => {
      const me = c.needAdmin(), a = S.byId(c.id), on = (await c.form()).str("on") === "1";
      if (!a) throw gone();
      // The one that was recommended last comes first
      db.run("UPDATE shared_packages SET featured = ? WHERE topic_id = ?", on ? Date.now() : 0, a.id);
      F.logAction(me.id, on ? "Upload recommended" : "Upload no longer recommended", a.title, S.href(a));
      return c.redirect("/admin/plugins", on ? "It now stands at the top of the catalogue." : "Saved.");
    });
  },
} satisfies Extension;
