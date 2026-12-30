/** The bot of the forum: its account and what it may do. */
import { get, post, type Ctx } from "../http.ts";
import * as B from "../bot.ts";
import { checkName } from "../auth.ts";
import { html, raw, type Raw } from "../html.ts";
import { db } from "../db.ts";
import { changeSettings, logAction } from "../forum.ts";
import { tr } from "../i18n.ts";
import { readImage } from "../images.ts";
import { saveSettings, settings } from "../settings.ts";
import { plural } from "../util.ts";
import { avatar, field, problem, select, userLink } from "../views/layout.ts";
import { adminPage, saveBar } from "../views/admin.ts";

const REMIND = [0, 3, 7, 14, 30], HOURS = [0, 12, 24, 48, 72], MOST = 2000;
const KEYS = ["bot", "botWelcome", "botWelcomeText", "botTour", "botReminder", "botReminderText", "botLevel", "botLevelText", "botUnanswered", "botUnansweredText"] as const;
type Values = Record<(typeof KEYS)[number] | "name", string>;

const TIMES = (n: string, unit: "day" | "hour") => Number(n) ? unit === "day" ? plural(Number(n), "day", "days") : plural(Number(n), "hour", "hours") : tr("Never");
function page(c: Ctx, error = "", v?: Values): Raw {
  const s = settings(), b = B.account(), now: Values = v ?? { ...Object.fromEntries(KEYS.map((k) => [k, s[k]])) as Values, name: b?.username ?? "" };
  const check = (name: "bot" | "botTour" | "botLevel", label: string) => html`<label class="check"><input type="checkbox" name="${name}"${now[name] === "1" && raw(" checked")}> ${label}</label>`;
  const text = (key: B.TextKey) => html`<div class="field"><label for="f-${key}">Text</label><textarea id="f-${key}" name="${key}" rows="4" maxlength="${MOST}" placeholder="${B.TEXTS[key]()}" aria-describedby="h-${key}">${"\n"}${now[key]}</textarea>
    <small id="h-${key}">${key === "botLevelText" ? tr("You can use {name}, {forum} and {level}.") : tr("You can use {name} and {forum}.")} ${tr("Leave it empty for the text you see there. Members then get it in their own language.")}</small></div>`;
  /** Folded up, with the answer that counts now, so that the page can be taken in at a glance. */
  const part = (title: string, state: string, body: Raw) => html`<details class="folds"${!!error && raw(" open")}><summary>${title}<small>${state}</small></summary>${body}</details>`;
  const welcome: [string, string][] = [["", tr("Never")], ["now", tr("Right after they signed up")], ["post", tr("After their first post")]];
  return adminPage(c, tr("Bot"), html`<h2>Bot</h2><p>The bot is an account of its own that writes to members by itself: a welcome, a short tour, a reminder. It follows the rules you choose here, is marked as a bot everywhere, and sends nothing to anybody outside the forum.</p>${problem(error)}
    <form method="post" action="/admin/bot" class="panel form"><h2>Account</h2>${check("bot", tr("The bot is on"))}
      ${field({ label: tr("Name"), name: "name", value: now.name, hint: tr("Nobody can log in to this account. Choose a name that doesn't sound like a person."), attrs: 'required maxlength="24" autocapitalize="off" spellcheck="false"' })}
      ${part(tr("Welcome"), welcome.find(([k]) => k === now.botWelcome)?.[1] ?? tr("Never"), html`${select(tr("Send new members a private message"), "botWelcome", welcome, now.botWelcome)}${text("botWelcomeText")}
        ${check("botTour", tr("Offer a short tour"))}<small class="under">Three small steps by private message: quoting, mentioning, formatting. The bot sees whether a step worked and goes on.</small>`)}
      ${part(tr("Reminder"), TIMES(now.botReminder, "day"), html`${select(tr("Write to members who still haven't posted after this time"), "botReminder", REMIND.map((d) => [d, TIMES(String(d), "day")]), now.botReminder)}${text("botReminderText")}`)}
      ${part(tr("Trust level"), now.botLevel === "1" ? tr("On") : tr("Off"), html`${check("botLevel", tr("Congratulate members on a new trust level"))}${text("botLevelText")}`)}
      ${part(tr("Topics without an answer"), TIMES(now.botUnanswered, "hour"), html`${select(tr("Reply in topics nobody has answered after this time"), "botUnanswered", HOURS.map((h) => [h, TIMES(String(h), "hour")]), now.botUnanswered)}${text("botUnansweredText")}
        <p class="hint">The topic still counts as unanswered. Only topics in forums where members may reply, never those of the team.</p>`)}
      <p class="hint">Whatever you turn on only counts for new members and topics from then on. Members can turn off the messages of the bot under “Notifications”.</p>${saveBar(tr("Save"))}</form>
    ${b && html`<section class="panel form"><h2>Picture</h2><p>${avatar(b as any, "l")} ${userLink(b.id, b.username)}</p><div data-asset="bot" data-to="/admin/bot/picture"><label class="btn quiet" for="a-bot">Choose file</label> <input class="sr" id="a-bot" type="file" accept="image/png,image/jpeg,image/webp"><p class="hint" role="status">PNG, JPEG or WebP, best a square.</p></div>
      ${b.avatar_at && html`<form method="post" action="/admin/bot/picture/remove"><button class="btn quiet">Remove</button></form>`}</section>`}`);
}
get("/admin/bot", (c) => { c.needAdmin(); return c.html(page(c)); });
post("/admin/bot", async (c) => {
  const me = c.needAdmin(), f = await c.form(), s = settings(), old = B.account(), now = String(Date.now());
  const one = (value: string, all: (string | number)[]) => all.map(String).includes(value) ? value : String(all[0]);
  const v: Values = { name: f.str("name", 60), bot: f.has("bot") ? "1" : "0", botWelcome: one(f.str("botWelcome"), ["", "now", "post"]), botTour: f.has("botTour") ? "1" : "0", botReminder: one(f.str("botReminder"), REMIND), botLevel: f.has("botLevel") ? "1" : "0", botUnanswered: one(f.str("botUnanswered"), HOURS),
    botWelcomeText: f.text("botWelcomeText").trim(), botReminderText: f.text("botReminderText").trim(), botLevelText: f.text("botLevelText").trim(), botUnansweredText: f.text("botUnansweredText").trim() };
  const wrong = checkName(v.name, old?.id ?? 0) || (Object.values(v).some((x) => x.length > MOST) ? tr`A text can have at most ${MOST} characters.` : "");
  if (wrong) return c.html(page(c, wrong, v), 422);
  // Counted from the moment something is turned on, also when the whole bot is
  const fresh = (key: "botWelcome" | "botReminder" | "botUnanswered") => { const on = (x: string) => !!x && x !== "0"; return v.bot === "1" && on(v[key]) && !(s.bot === "1" && on(s[key])) ? { [`${key}Since`]: now } : {}; };
  db.tx(() => {
    B.setAccount(v.name);
    const { name: _, ...rest } = v;
    saveSettings({ ...fresh("botWelcome"), ...fresh("botReminder"), ...fresh("botUnanswered") });
    changeSettings(me.id, rest, "/admin/bot", "Bot changed");
    // Levels reached while nobody looked are not news
    if (v.botLevel === "1" && v.bot === "1" && !(s.botLevel === "1" && s.bot === "1")) db.run("UPDATE bot_members SET level = NULL");
    if (v.name !== old?.username) logAction(me.id, "Bot changed", old ? `${old.username} → ${v.name}` : v.name, "/admin/bot");
  });
  return c.redirect("/admin/bot", "Saved.");
});
post("/admin/bot/picture", async (c) => {
  const me = c.needAdmin(), b = B.account(), data = await c.raw(1_500_000);
  let x: ReturnType<typeof readImage> | undefined;
  try { x = readImage(data); } catch { /* answered below */ }
  if (!b || !x || x.mime === "image/gif") return c.json({ error: tr("Please choose a PNG, JPEG or WebP image.") }, 422);
  const { mime, data: clean } = x;
  db.tx(() => {
    db.run("INSERT INTO avatars VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET mime = excluded.mime, data = excluded.data", b.id, mime, clean);
    db.run("UPDATE users SET avatar_at = ? WHERE id = ?", Date.now(), b.id);
    logAction(me.id, "Bot changed", b.username, "/admin/bot");
  });
  return c.json({ ok: true });
});
post("/admin/bot/picture/remove", (c) => {
  c.needAdmin();
  const b = B.account();
  if (b) { db.run("DELETE FROM avatars WHERE user_id = ?", b.id); db.run("UPDATE users SET avatar_at = NULL WHERE id = ?", b.id); }
  return c.redirect("/admin/bot", "Removed.");
});
