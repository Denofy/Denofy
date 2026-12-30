/** The calendar: the month and the list, single events, answers, and its settings. */
import { counted, tr, trPairs } from "../i18n.ts";
import { HttpError, forbidden, get, notFound, post, type Ctx, type Form } from "../http.ts";
import { html, raw, type Raw } from "../html.ts";
import * as K from "../calendar.ts";
import { randomBytes } from "node:crypto";
import { Access } from "../access.ts";
import { isBanned } from "../auth.ts";
import { config } from "../config.ts";
import { db, type Row } from "../db.ts";
import * as F from "../forum.ts";
import { checkText, REFUSED } from "../rules.ts";
import * as Rep from "../reports.ts";
import { plain, shorten } from "../seo.ts";
import { settings } from "../settings.ts";
import { DAY, fmt, HOUR, Limiter, url, wallDate, wallMonth, wallTime, weekday } from "../util.ts";
import { avatar, editor, field, layout, problem, select, userLink, when } from "../views/layout.ts";
import { adminPage } from "./admin.ts";
import { reportForm, takeReport } from "./reports.ts";

const limit = new Limiter(20, 24 * HOUR);
const see = (c: Ctx) => { if (!K.mayView(c.access)) throw notFound("There is no calendar here."); };
function event(c: Ctx): Row {
  see(c);
  const e = K.find(c.id);
  if (!e) throw notFound("This event doesn't exist.");
  return e;
}
const cancelled = () => html`<span class="tag bad">Cancelled</span>`;

/* ---------- Month and list ---------- */

function month(c: Ctx, first: number): Raw {
  const d = new Date(first), next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1), from = first - ((d.getUTCDay() + 6) % 7) * DAY, today = K.dayOf(K.clock(Date.now()));
  const weeks = Math.ceil((next - from) / (7 * DAY)), all = K.between(from, from + weeks * 7 * DAY), add = K.mayAdd(c.access);
  const cell = (t: number) => {
    const day = K.dayOf(t), out = t < first || t >= next, list = all.filter((x) => K.wall(K.dayOf(x.from)) <= t && (x.event.all_day ? x.to : Math.max(x.from, x.to - 1)) >= t);
    return html`<td class="${[out && "out", !list.length && "free", day === today && "today"].filter(Boolean).join(" ")}"><p><span class="n" aria-hidden="true">${new Date(t).getUTCDate()}</span><span class="full">${wallDate(t)}</span>${add && !out && html`<a href="/calendar/new?day=${day}" class="add" aria-label="Add an event on ${wallDate(t)}">+</a>`}</p>
      ${list.length > 0 && html`<ul>${list.map((x) => html`<li${x.off && raw(' class="off"')}><a href="${K.link(x)}">${!x.event.all_day && x.day === day && html`<time>${wallTime(x.from)}</time> `}${x.event.title}</a>${x.off && html`<span class="sr"> Cancelled</span>`}</li>`)}</ul>`}</td>`;
  };
  return html`<table class="month panel"><caption class="sr">${wallMonth(first)}</caption><thead><tr>${[0, 1, 2, 3, 4, 5, 6].map((i) => html`<th scope="col"><abbr title="${weekday(from + i * DAY, true)}">${weekday(from + i * DAY)}</abbr></th>`)}</tr></thead>
    <tbody>${Array.from({ length: weeks }, (_, w) => html`<tr>${[0, 1, 2, 3, 4, 5, 6].map((i) => cell(from + (w * 7 + i) * DAY))}</tr>`)}</tbody></table>
    ${!all.some((x) => x.to >= first && x.from < next) && html`<p class="empty panel nothing">Nothing planned in this month.</p>`}`;
}
const row = (d: K.Date1) => { const n: number = db.value("SELECT COUNT(*) FROM event_answers WHERE event_id = ? AND day = ? AND answer = 'yes'", d.event.id, d.day); return html`<li><div class="leaf" aria-hidden="true"><b>${new Date(d.from).getUTCDate()}</b>${weekday(d.from)}</div><div><h3><a href="${K.link(d)}">${d.event.title}</a>${d.off && html` ${cancelled()}`}</h3><p>${K.spoken(d)}${d.event.place && ` · ${d.event.place}`}${n > 0 && html` · ${fmt(n)} ${counted(n, "will be there", "will be there")}`}</p></div></li>`; };
/** The next events, for the first page. */
export function nextEvents(c: Ctx, count = 4): Raw {
  // An event that repeats appears once, with its next day
  const seen = new Set<number>(), list = (K.mayView(c.access) ? K.upcoming(Infinity, 90) : []).filter((d) => !seen.has(d.event.id) && !!seen.add(d.event.id)).slice(0, count);
  return html`${list.length > 0 && html`<ul class="brief">${list.map((d) => html`<li><div class="leaf" aria-hidden="true"><b>${new Date(d.from).getUTCDate()}</b>${weekday(d.from)}</div><p><a href="${K.link(d)}">${d.event.title}</a><span>${K.spoken(d)}</span></p></li>`)}</ul>`}`;
}

get("/calendar", (c) => {
  see(c);
  const now = K.clock(Date.now()), here = K.dayOf(now).slice(0, 7), wish = c.q("month"), list = c.q("view") === "list";
  const at = /^(19|20|21)\d\d-(0[1-9]|1[0-2])$/.test(wish) ? wish : here, first = K.wall(at + "-01"), d = new Date(first), step = (n: number) => K.dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).slice(0, 7);
  const next = list ? K.upcoming(50) : [];
  return c.html(layout(c, { title: list ? tr("Next events") : tr`Calendar: ${wallMonth(first)}`, meta: { canonical: "/calendar", hide: !!wish || settings().calendar !== "all" }, body: html`<div class="head"><h1>${tr("Calendar")}</h1>${K.mayAdd(c.access) && html`<a class="btn" href="/calendar/new">Add an event</a>`}</div>
    <nav class="tabs" aria-label="Ways to look at the calendar"><a href="/calendar"${!list && raw(' aria-current="page"')}>Month</a><a href="/calendar?view=list"${list && raw(' aria-current="page"')}>Next events</a></nav>
    ${list ? next.length ? html`<h2 class="sr">Next events</h2><ul class="events panel">${next.map(row)}</ul>` : html`<p class="empty panel">Nothing is planned yet.</p>`
      : html`<div class="turn"><a class="btn quiet small" href="/calendar?month=${step(-1)}" rel="nofollow">Back<span class="sr"> to ${wallMonth(K.wall(step(-1) + "-01"))}</span></a><h2>${wallMonth(first)}</h2><a class="btn quiet small" href="/calendar?month=${step(1)}" rel="nofollow">Next<span class="sr">: ${wallMonth(K.wall(step(1) + "-01"))}</span></a>${at !== here && html`<a href="/calendar">Today</a>`}</div>${month(c, first)}`}
    <p class="hint">${tr`All times: ${K.zoneName()}.`} <a href="/calendar.ics">Download for your own calendar</a>${c.user && html` · <a href="/calendar/address">Keep your own calendar up to date</a>`}</p>` }));
});
const file = (name: string, body: string) => ({ status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.ics"`, "Cache-Control": "private, max-age=300" }, body });
get("/calendar.ics", (c) => { see(c); const now = K.clock(Date.now()); return file("calendar", K.ics(K.between(now - 30 * DAY, now + 365 * DAY), settings().name)); });

/** A private address: programs can't log in, so whoever knows it sees what this member may see. */
get("/calendar/address", (c) => {
  see(c);
  const u = c.need(), at = u.calendar_key && `${config.siteUrl}/calendar/feed/${u.calendar_key}`;
  return c.html(layout(c, { title: tr("Your calendar address"), narrow: true, crumbs: [["/calendar", tr("Calendar")]], body: html`<h1>Your calendar address</h1><section class="panel form">
    <p>Add this address to the calendar on your phone or computer as a subscription. New and changed events then appear there by themselves.</p>
    ${at ? html`${field({ label: tr("Your private address"), name: "address", value: at, attrs: "readonly", hint: tr("Keep it to yourself: whoever knows it can read the calendar without logging in.") })}<p><a class="btn quiet small" href="${at.replace(/^https?:/, "webcal:")}">Open in my calendar</a></p>` : html`<p class="hint">You don't have an address yet.</p>`}
    <form method="post" action="/calendar/address" class="row"><button class="btn" name="do" value="new">${at ? tr("Make a new address") : tr("Make my address")}</button>${at && html`<button class="btn quiet" name="do" value="off">Turn it off</button>`}</form>${at && html`<p class="hint">With a new address, the old one stops working.</p>`}</section>` }));
});
post("/calendar/address", async (c) => {
  see(c);
  const u = c.need(), off = (await c.form()).str("do") === "off";
  db.run("UPDATE users SET calendar_key = ? WHERE id = ?", off ? null : randomBytes(24).toString("base64url"), u.id);
  return c.redirect("/calendar/address", off ? "The address no longer works." : "Your address is ready.");
});
get("/calendar/feed/:key", (c) => {
  const u = /^[\w-]{32}$/.test(c.params.key) && db.get("SELECT * FROM users WHERE calendar_key = ? AND deleted_at IS NULL", c.params.key);
  if (!u || isBanned(u) || !K.mayView(new Access(u))) throw notFound("There is no calendar here.");
  const now = K.clock(Date.now());
  return { status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, no-cache", "X-Robots-Tag": "noindex" }, body: K.ics(K.between(now - 30 * DAY, now + 365 * DAY), settings().name, true) };
});

/* ---------- One event ---------- */

const ANSWERS: [K.Answer, string][] = [["yes", "I'll be there"], ["maybe", "Maybe"], ["no", "I can't come"]];
function people(list: Row[], what: K.Answer, title: string): Raw {
  const some = list.filter((x) => x.answer === what);
  return html`${some.length > 0 && html`<h3>${title} (${fmt(some.length)})</h3><ul class="who">${some.slice(0, 100).map((p) => html`<li>${avatar(p as any, "s")}${userLink(p.id, p.username)}</li>`)}</ul>${some.length > 100 && html`<p class="hint">${tr`And ${fmt(some.length - 100)} more`}</p>`}`}`;
}
function eventPage(c: Ctx, e: Row, d: K.Date1, error = ""): Raw {
  const list = K.answers(e, d.day), yes = list.filter((x) => x.answer === "yes").length, mine = c.user && list.find((x) => x.id === c.user!.id)?.answer, past = K.over(d), mayEdit = K.mayChange(c.access, e);
  const topic = e.topic_id && db.get("SELECT * FROM topics WHERE id = ? AND deleted_at IS NULL AND pending = 0", e.topic_id), now = K.clock(Date.now());
  const more = e.repeats ? K.datesOf(e, now, now + 2 * 366 * DAY).filter((x) => x.day !== d.day).slice(0, 5) : [];
  return layout(c, { title: e.title, crumbs: [["/calendar", tr("Calendar")]], meta: { canonical: `/event/${e.id}`, hide: settings().calendar !== "all", description: e.html ? shorten(plain(e.html)) : K.spoken(d) }, body: html`<h1>${e.title}${d.off && html` ${cancelled()}`}</h1>${problem(error)}
    <article class="panel form event"><dl class="facts"><div><dt>When</dt><dd>${K.spoken(d)}${!e.all_day && html` <small>${K.zoneName()}</small>`}</dd></div>${e.place && html`<div><dt>Where</dt><dd>${e.place}</dd></div>`}
      ${e.repeats && html`<div><dt>Repeats</dt><dd>${tr(K.REPEATS.find(([k]) => k === e.repeats)![1])}${e.repeat_until && html` ${tr`until ${wallDate(K.wall(e.repeat_until))}`}`}</dd></div>`}${e.seats > 0 && html`<div><dt>Places</dt><dd>${tr`${fmt(yes)} of ${fmt(e.seats)} taken`}</dd></div>`}</dl>
      ${e.html && html`<div class="prose">${raw(e.html)}</div>`}${topic && c.access.sees(topic) && html`<p>Talk about it: <a href="${url("topic", topic.id, topic.title)}">${topic.title}</a></p>`}
      <p class="hint">Added by ${userLink(e.user_id, e.username)}, ${when(e.created_at)}${e.edited_at && html`, changed ${when(e.edited_at)}`}</p>
      <div class="row"><a class="btn quiet small" href="/event/${e.id}/ics?day=${d.day}">Save to my calendar</a>${mayEdit && html`<a class="btn quiet small" href="/event/${e.id}/edit">Edit</a>${!past && html`<form method="post" action="/event/${e.id}/cancel"><input type="hidden" name="day" value="${e.repeats ? d.day : ""}">${d.off ? html`<button class="btn quiet small" name="undo" value="1">Takes place after all</button>` : html`<button class="btn quiet small">${e.repeats ? tr("Cancel this day") : tr("Cancel event")}</button>`}</form>`}<a class="btn quiet small" href="/event/${e.id}/remove">Delete</a>`}${c.user && c.user.id !== e.user_id && !Rep.hasReported("event", e.id, c.user.id) && html`<a class="btn quiet small" href="/event/${e.id}/report">Report</a>`}</div></article>
    <section class="panel form"><h2>Who is coming?</h2>${c.user && !past && !d.off ? html`<form method="post" action="/event/${e.id}/answer" class="row"><input type="hidden" name="day" value="${d.day}">${ANSWERS.map(([k, label]) => html`<button class="btn small${mine === k ? "" : " quiet"}" name="answer" value="${mine === k ? "" : k}" aria-pressed="${mine === k ? "true" : "false"}"${k === "yes" && mine !== "yes" && e.seats > 0 && yes >= e.seats && raw(" disabled")}>${tr(label)}</button>`)}</form>` : !c.user && !past && !d.off && html`<p><a href="/login?next=/event/${e.id}">Log in</a> to say whether you will be there.</p>`}
      ${c.user ? html`${people(list, "yes", past ? tr("Said yes") : tr("Will be there"))}${people(list, "maybe", tr("Maybe"))}${people(list, "no", tr("Can't come"))}` : yes > 0 && html`<p>${fmt(yes)} ${counted(yes, "will be there", "will be there")}</p>`}${!list.length && html`<p class="hint">Nobody has answered yet.</p>`}</section>
    ${more.length > 0 && html`<section class="panel form"><h2>More days</h2><ul class="plain">${more.map((x) => html`<li><a href="${K.link(x)}">${K.spoken(x)}</a>${x.off && html` ${cancelled()}`}</li>`)}</ul></section>`}` });
}
function dateFor(e: Row, day: string): K.Date1 {
  const d = K.dateOf(e, day);
  if (!d) throw notFound("The event doesn't take place on this day.");
  return d;
}
get("/event/:id", (c) => { const e = event(c); return c.html(eventPage(c, e, dateFor(e, c.q("day")))); });
get("/event/:id/ics", (c) => { const e = event(c), d = dateFor(e, c.q("day")); return file(`event-${e.id}`, K.ics([d], e.title)); });
post("/event/:id/answer", async (c) => {
  const u = c.needConfirmed(), e = event(c), f = await c.form(), d = dateFor(e, f.str("day")), wish = f.str("answer");
  const error = K.answer(d, u.id, ANSWERS.find(([k]) => k === wish)?.[0] ?? "");
  return error ? c.html(eventPage(c, e, d, error), 422) : c.redirect(K.link(d), wish ? "Your answer is saved." : "Your answer is taken back.");
});

/* ---------- Writing ---------- */

const EMPTY: K.EventInput = { title: "", place: "", body: "", starts: "", ends: "", allDay: false, repeats: "", until: "", seats: 0, topicId: null };
const fromRow = (e: Row): K.EventInput => ({ title: e.title, place: e.place, body: e.body, starts: e.starts, ends: e.ends, allDay: !!e.all_day, repeats: e.repeats, until: e.repeat_until, seats: e.seats, topicId: e.topic_id });
function eventForm(c: Ctx, x: K.EventInput, action: string, back: string, error = ""): Raw {
  c.noFiles = true; // files belong to posts
  const isNew = action === "/calendar/new", date = (s: string) => s.slice(0, 10), time = (s: string) => s.slice(11, 16);
  return layout(c, { title: isNew ? tr("Add an event") : tr("Edit event"), narrow: true, crumbs: [["/calendar", tr("Calendar")]], body: html`<h1>${isNew ? tr("Add an event") : tr("Edit event")}</h1>${problem(error)}
    <form method="post" action="${action}" class="panel form">${field({ label: tr("Title"), name: "title", value: x.title, attrs: 'required minlength="3" maxlength="120" autocomplete="off"' })}
      <div class="inline two">${field({ label: tr("First day"), name: "from", type: "date", value: date(x.starts), attrs: "required" })}${field({ label: tr("Begins at"), name: "from-time", type: "time", value: time(x.starts) })}${field({ label: tr("Last day"), name: "to", type: "date", value: date(x.ends), hint: tr("Empty means the same day.") })}${field({ label: tr("Ends at"), name: "to-time", type: "time", value: time(x.ends) })}</div>
      <p class="hint">${tr`Times are those in ${K.zoneName()}. Without a time, it lasts all day.`}</p>
      ${field({ label: tr("Place"), name: "place", value: x.place, attrs: 'maxlength="200"' })}${editor(x.body, "", tr("Description"), "body", false, false)}
      <details${(x.repeats || x.seats || x.topicId) && raw(" open")}><summary>Repeat, places and topic</summary>${select(tr("Repeat"), "repeats", trPairs(K.REPEATS), x.repeats)}${field({ label: tr("Repeat until"), name: "until", type: "date", value: x.until, hint: tr("Empty means without an end.") })}
        ${field({ label: tr("Number of places"), name: "seats", type: "number", value: x.seats || "", hint: tr("When they are taken, nobody else can say yes. Empty means as many as like."), attrs: 'min="0" max="100000"' })}${field({ label: tr("Address of a topic about it"), name: "topic", value: x.topicId ? `/topic/${x.topicId}` : "", attrs: 'maxlength="300"' })}</details>
      <div class="row"><button class="btn">${isNew ? tr("Add event") : tr("Save")}</button><a class="btn quiet" href="${back}">Cancel</a></div></form>` });
}
function read(f: Form): K.EventInput {
  const from = f.str("from", 10), to = f.str("to", 10) || from, at = f.str("from-time", 5), until = f.str("to-time", 5) || (to === from ? at : ""), allDay = !at;
  return { title: f.str("title", 120), place: f.str("place", 200), body: f.text("body"), allDay, starts: allDay ? from : `${from}T${at}`, ends: allDay ? to : until ? `${to}T${until}` : "", repeats: K.REPEATS.some(([k]) => k === f.str("repeats")) ? f.str("repeats") : "", until: f.str("until", 10), seats: Math.min(Math.max(0, f.int("seats")), 100000), topicId: Number(/(?:^|\/topic\/)(\d{1,15})(?:\D|$)/.exec(f.str("topic", 300))?.[1]) || null };
}
/** Also what the rules of the forum say about texts. A topic only counts if the member can see it. */
function wrong(c: Ctx, x: K.EventInput, old?: Row): string {
  if (x.topicId && x.topicId !== old?.topic_id) { const t = db.get("SELECT * FROM topics WHERE id = ? AND deleted_at IS NULL AND pending = 0", x.topicId); if (!t || !c.access.sees(t)) return "This topic doesn't exist."; }
  return K.check(x, old) || (x.body.length > 10_000 ? "The text is too long." : F.checkPictures(x.body, old?.body) || (!c.access.team("fast") && checkText(`${x.title}\n${x.place}\n${x.body}`) ? REFUSED : ""));
}
function needAdd(c: Ctx): Row {
  const u = c.needConfirmed();
  see(c);
  if (!K.mayAdd(c.access)) throw forbidden();
  return u;
}
get("/calendar/new", (c) => { needAdd(c); const day = c.q("day"); return c.html(eventForm(c, { ...EMPTY, starts: K.isDay(day) ? day : "" }, "/calendar/new", "/calendar")); });
post("/calendar/new", async (c) => {
  const u = needAdd(c), x = read(await c.form()), error = wrong(c, x), key = String(u.id);
  if (error) return c.html(eventForm(c, x, "/calendar/new", "/calendar", error), 422);
  if (limit.blocked(key) && !c.access.team("events")) throw new HttpError(429, "That's a lot of events for one day. Try again tomorrow.");
  limit.hit(key);
  return c.redirect(`/event/${K.add(u.id, x)}`, "Event added.");
});
function needChange(c: Ctx): Row {
  c.needConfirmed();
  const e = event(c);
  if (!K.mayChange(c.access, e)) throw forbidden();
  return e;
}
get("/event/:id/edit", (c) => { const e = needChange(c); return c.html(eventForm(c, fromRow(e), `/event/${e.id}/edit`, `/event/${e.id}`)); });
post("/event/:id/edit", async (c) => {
  const e = needChange(c), x = read(await c.form()), error = wrong(c, x, e);
  if (error) return c.html(eventForm(c, x, `/event/${e.id}/edit`, `/event/${e.id}`, error), 422);
  K.change(e, x, c.user!.id);
  if (e.user_id !== c.user!.id) F.logAction(c.user!.id, "Event changed", e.title, `/event/${e.id}`);
  return c.redirect(`/event/${e.id}`, "Saved.");
});
post("/event/:id/cancel", async (c) => {
  const e = needChange(c), f = await c.form(), day = e.repeats ? f.str("day") : "", d = dateFor(e, day), undo = f.has("undo");
  if (undo) { K.callOn(e, e.cancelled_at ? "" : day); } else if (!d.off) K.callOff(e, c.user!.id, day);
  if (e.user_id !== c.user!.id) F.logAction(c.user!.id, undo ? "Event takes place after all" : "Event cancelled", e.title, `/event/${e.id}`);
  return c.redirect(K.link(d), undo ? "The event takes place." : "Cancelled. Everyone who wanted to come has been told.");
});
const removeForm = (c: Ctx, e: Row, error = "") => layout(c, { title: tr("Delete event"), narrow: true, body: html`<h1>${tr("Delete event")}</h1>${problem(error)}<form method="post" class="panel form"><p>“${e.title}” will be gone for good${e.repeats && tr(", with all its days")}. Those who wanted to come will be told.</p>
  ${e.user_id !== c.user!.id && html`<div class="field"><label for="f-reason">Reason</label><textarea id="f-reason" name="reason" rows="3" maxlength="1000" required aria-describedby="h-reason"></textarea><small id="h-reason">${e.username} will read this.</small></div>`}<div class="row"><button class="btn danger">Delete</button><a class="btn quiet" href="/event/${e.id}">Cancel</a></div></form>` });
get("/event/:id/remove", (c) => c.html(removeForm(c, needChange(c))));
post("/event/:id/remove", async (c) => {
  const e = needChange(c), me = c.user!.id, reason = (await c.form()).text("reason").slice(0, 1000);
  if (e.user_id !== me && !reason) return c.html(removeForm(c, e, "Give a reason. The author will read it."), 422);
  K.remove(e, me, reason);
  if (e.user_id !== me) F.logAction(me, "Event deleted", `${e.title}: ${reason}`);
  return c.redirect("/calendar", "Event deleted.");
});

const forTeam = (c: Ctx, e: Row, error = "") => reportForm(c, tr("Report an event"), html`<div class="panel form"><h2>${e.title}</h2>${e.place && html`<p>${e.place}</p>`}<div class="prose">${raw(e.html)}</div></div>`, `/event/${e.id}`, error);
function notMine(c: Ctx): Row { const u = c.need(), e = event(c); if (e.user_id === u.id) throw forbidden(); return e; }
get("/event/:id/report", (c) => c.html(forTeam(c, notMine(c))));
post("/event/:id/report", async (c) => {
  const e = notMine(c), error = await takeReport(c, "event", e.id, e.user_id);
  return error ? c.html(forTeam(c, e, error), 422) : c.redirect(`/event/${e.id}`, "Thanks, the moderators will take a look.");
});

/* ---------- Settings ---------- */

const zones = (): string[] => ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];
const settingsPage = (c: Ctx, error = "") => { const s = settings(); return adminPage(c, tr("Calendar"), html`${problem(error)}<form method="post" class="panel form">
  ${select(tr("Who sees the calendar"), "calendar", [["0", tr("Nobody, it is turned off")], ["members", tr("Members who are logged in")], ["all", tr("Everyone")]], s.calendar)}
  ${select(tr("Who can add events"), "calendarAdd", [["staff", tr("Only the team")], ["regular", tr("The team and regular members")], ["members", tr("All members")]], s.calendarAdd)}
  <div class="field"><label for="f-timeZone">Time zone</label><input id="f-timeZone" name="timeZone" value="${s.timeZone}" list="zones" maxlength="60" required aria-describedby="h-timeZone"><datalist id="zones">${zones().map((z) => html`<option value="${z}">`)}</datalist><small id="h-timeZone">Times in the calendar are those of this place, with summer time. For example Europe/Berlin.</small></div>
  <button class="btn">Save</button></form><p class="hint">The team can change and delete every event. Members can report events of others.</p>`); };
get("/admin/calendar", (c) => { c.needAdmin(); return c.html(settingsPage(c)); });
post("/admin/calendar", async (c) => {
  const me = c.needAdmin(), f = await c.form(), zone = f.str("timeZone", 60);
  if (!K.isZone(zone)) return c.html(settingsPage(c, "This time zone doesn't exist. Choose one from the list."), 422);
  F.changeSettings(me.id, { calendar: ["members", "all"].includes(f.str("calendar")) ? f.str("calendar") : "0", calendarAdd: ["regular", "members"].includes(f.str("calendarAdd")) ? f.str("calendarAdd") : "staff", timeZone: zone }, "/admin/calendar");
  return c.redirect("/admin/calendar", "Saved.");
});
