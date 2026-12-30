// Convenience on top. Everything important works without this script.
const tr = (text, ...values) => (window.words?.[text] ?? text).replace(/\{(\d)\}/g, (_, i) => values[i]);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage blocked */ } },
};

/* Movement: everything below is decoration. Whoever asked the device for less of it gets the result at once. */
const calm = matchMedia("(prefers-reduced-motion: reduce)"), EASE = "cubic-bezier(.2, .8, .2, 1)";
const wait = (ms) => new Promise((ok) => setTimeout(ok, calm.matches ? 0 : ms));
/** Folds a row away, and what is below moves up. */
async function fold(el) {
  if (!calm.matches && el.offsetHeight) {
    const s = getComputedStyle(el), gap = parseFloat(getComputedStyle(el.parentElement).rowGap) || 0;
    el.style.overflow = "hidden"; el.style.minHeight = "0"; el.style.transformOrigin = "top"; el.style.pointerEvents = "none";
    await el.animate([
      { height: `${el.offsetHeight}px`, paddingBlock: `${s.paddingTop} ${s.paddingBottom}`, marginBlock: `${s.marginTop} ${s.marginBottom}`, opacity: 1, transform: "perspective(700px) rotateX(0)" },
      { height: 0, paddingBlock: 0, marginBlock: `0 ${-gap}px`, borderBlockWidth: 0, opacity: 0, transform: "perspective(700px) rotateX(-70deg)" }], { duration: 280, easing: EASE }).finished.catch(() => {});
  }
  el.remove();
}
/** Rows change places: they slide from where they were to where `change` puts them. */
function shift(rows, change) {
  const was = rows.map((x) => x.getBoundingClientRect().top);
  for (const x of rows) for (const a of x.getAnimations()) if (a.id === "shift") a.cancel();
  change();
  if (!calm.matches) rows.forEach((x, i) => { const by = was[i] - x.getBoundingClientRect().top; if (by) x.animate({ translate: [`0 ${by}px`, "0 0"] }, { id: "shift", duration: 220, easing: EASE }); });
}
/** Rolls every digit of a number to its new place. The text itself stays there for screen readers. */
const rolling = new WeakMap();
function roll(el, was) {
  rolling.get(el)?.();
  const text = el.textContent, plain = (s) => s.replace(/\D/g, ""), old = plain(was), now = plain(text), up = Number(now) > Number(old);
  if (calm.matches || old === now || !now) return;
  const make = (cls, ...inner) => { const x = document.createElement("span"); x.className = cls; x.append(...inner); return x; };
  let place = now.length; const reels = [], view = make("digits");
  view.setAttribute("aria-hidden", "true");
  for (const ch of text) {
    if (!/\d/.test(ch)) { view.append(ch); continue; }
    const from = old.at(-place) && place <= old.length ? Number(old.at(-place)) : null, to = Number(ch), steps = [];
    place--;
    if (from === null) steps.push("", to); else for (let d = from; ; d = (d + (up ? 1 : 9)) % 10) { steps.push(d); if (d === to) break; }
    if (!up) steps.reverse();
    const reel = make("", ...steps.map((d) => make("", String(d)))); reels.push([reel, steps.length, place]);
    view.append(make("digit", reel));
  }
  el.replaceChildren(make("sr", text), view);
  const end = () => { if (rolling.get(el) === end) { rolling.delete(el); if (el.contains(view)) el.textContent = text; } };
  rolling.set(el, end);
  Promise.all(reels.map(([reel, n, i]) => {
    const far = `translateY(${(-100 * (n - 1)) / n}%)`, near = "translateY(0)";
    return reel.animate({ transform: up ? [near, far] : [far, near] }, { duration: 420, delay: i * 50, easing: EASE, fill: "both" }).finished;
  })).then(end, end);
}

/* Drafts belong to one account. Several people may share this browser. */
const me = document.body.dataset.user;
const draftKey = (name) => `draft:${me}:${name}`;
try { for (const k of Object.keys(localStorage)) if (/^draft:(new-|topic-|message-)/.test(k)) localStorage.removeItem(k); } catch { /* storage blocked */ } // from before drafts had an owner
document.addEventListener("submit", (e) => {
  if (!e.target.getAttribute("action")?.endsWith("/logout")) return;
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(`draft:${me}:`)) localStorage.removeItem(k); } catch { /* the server still has them */ }
});

/* Short messages at the bottom. They leave by themselves, longer ones later. */
const toasts = document.body.appendChild(Object.assign(document.createElement("div"), { className: "toasts" }));
toasts.setAttribute("role", "status");
/* Several of them lie on a pile, the newest on top. With the mouse, the keyboard or a tap the pile opens, and nothing leaves while somebody reads. */
const pile = { all: [], open: false };
function stack() {
  const all = pile.all, front = all.at(-1)?.tall ?? 0;
  let up = 0;
  toasts.classList.toggle("many", all.length > 1); toasts.classList.toggle("open", pile.open);
  [...all].reverse().forEach((t, i) => {
    const s = t.el.style;
    s.zIndex = String(100 - i); t.el.classList.toggle("back", i > 0 && !pile.open); s.height = pile.open || !i ? "" : `${front}px`;
    s.translate = `0 ${pile.open ? -up : -10 * i}px`; s.scale = pile.open ? "1" : String(1 - 0.05 * i);
    s.opacity = pile.open || i < 3 ? "1" : "0";
    up += t.tall + 8;
  });
}
function openPile(open) {
  if (open === pile.open) return;
  pile.open = open;
  for (const t of pile.all) { clearTimeout(t.timer); if (!open) t.timer = setTimeout(t.leave, 2000); }
  stack();
}
let closing; // the mouse may cross the gaps between them
toasts.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { clearTimeout(closing); openPile(true); } });
toasts.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") closing = setTimeout(openPile, 250, false); });
toasts.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) openPile(true); });
toasts.addEventListener("focusout", (e) => { if (!toasts.contains(e.relatedTarget)) openPile(false); });
document.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" && !toasts.contains(e.target)) openPile(false); });
function toast(text, done = false) {
  const el = document.createElement("button"), t = { el };
  el.type = "button"; el.textContent = text; el.title = tr("Close");
  if (done) el.prepend(tick());
  t.leave = () => {
    clearTimeout(t.timer);
    if (!pile.all.includes(t)) return;
    pile.all.splice(pile.all.indexOf(t), 1); if (!pile.all.length) pile.open = false;
    el.classList.add("gone"); setTimeout(() => el.remove(), 180); stack();
  };
  // A finger opens the pile first
  el.addEventListener("click", (e) => { if (e.pointerType !== "mouse" && e.detail && !pile.open && pile.all.length > 1) openPile(true); else t.leave(); });
  pile.all.push(t); toasts.append(el);
  toasts.classList.toggle("many", pile.all.length > 1);
  for (const x of pile.all) { x.el.style.height = ""; x.tall = x.el.offsetHeight; } // they all get the same width as soon as there are two
  if (!pile.open) t.timer = setTimeout(t.leave, 3500 + text.length * 60);
  stack();
}
/** A tick that draws itself: first the circle closes, then the tick. */
function tick() {
  const make = (name, attrs) => { const x = document.createElementNS("http://www.w3.org/2000/svg", name); for (const [k, v] of Object.entries(attrs)) x.setAttribute(k, v); return x; };
  const svg = make("svg", { viewBox: "0 0 24 24", class: "icon tick", "aria-hidden": "true" });
  svg.append(make("circle", { cx: 12, cy: 12, r: 10, pathLength: 1 }), make("path", { d: "m7.5 12.5 3 3 6-6.5", pathLength: 1 }));
  return svg;
}
/* What the last page wanted to say. The empty place has to be there first, or screen readers miss it. */
for (const el of $$("[data-flash]")) { el.remove(); setTimeout(() => toast(el.textContent, el.dataset.flash === "done"), 60); }

/* Questions before something is done */
const sure = new WeakSet();
function ask(text, action, danger) {
  const box = document.createElement("dialog"), p = document.createElement("p"), row = document.createElement("div");
  const button = (label, value, cls) => Object.assign(document.createElement("button"), { type: "button", textContent: label, className: cls, onclick: () => box.close(value) });
  box.className = "sure"; p.id = "sure-text"; p.textContent = text; row.className = "row";
  box.setAttribute("aria-labelledby", p.id);
  row.append(button(tr("Cancel"), "", "btn quiet"), button(action, "yes", danger ? "btn danger" : "btn"));
  box.append(p, row); document.body.append(box);
  box.addEventListener("click", (e) => { if (e.target === box) box.close(""); });
  return new Promise((done) => { box.addEventListener("close", () => { box.remove(); done(box.returnValue === "yes"); }); box.showModal(); });
}
document.addEventListener("submit", (e) => {
  const form = e.target, by = e.submitter, text = by?.dataset.confirm ?? form.dataset.confirm;
  if (!text || sure.delete(form)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  // The button says itself what happens
  const label = by ? [...by.childNodes].filter((n) => !n.classList?.contains("sr")).map((n) => n.textContent).join("").trim() : "";
  ask(text, label || tr("Yes"), !by || by.matches(".danger, .bad")).then((yes) => { if (yes) { sure.add(form); form.requestSubmit(by); } else by?.focus(); });
}, true);

/** The numbers in a part of the page, by what they count. */
const numbers = (el) => new Map($$("b", el).filter((b) => /^[\d.,\s\u00a0\u202f]+$/.test(b.textContent)).map((b) => [b.parentElement.textContent.replace(/[\d.,\s\u00a0\u202f]/g, "").replace(/s$/, ""), b]));
/** The small counters in the header and in the quick menu. */
function counters(count) {
  for (const [key, label] of [["notices", (n) => tr("Notifications, {0} unread", n)], ["messages", (n) => tr("Messages, {0} unread", n)]]) for (const el of $$(`[data-count=${key}]`)) {
    const n = count(key), was = el.hidden ? "0" : (rolling.get(el)?.(), el.textContent);
    if (String(n) === was) continue;
    el.textContent = n; el.hidden = !n;
    if (n) roll(el, was);
    if (key === "notices" && n > Number(was) && el.closest(".me")) document.dispatchEvent(new Event("notices"));
    if (el.closest(".me")) el.parentElement.setAttribute("aria-label", label(n));
  }
}
/** The same from a page that came as an answer. */
const countersOf = (page) => { if (page.querySelector("[data-count]")) counters((key) => Number(page.querySelector(`[data-count="${key}"]`)?.textContent) || 0); };
/** A row that was deleted: it folds away, the next one gets the focus, and an empty list says so. */
async function takeOut(row, what, page, url) {
  const all = $$(`main ${what}:has([data-away])`), at = all.indexOf(row), next = all[at + 1] ?? all[at - 1], had = row.contains(document.activeElement);
  await fold(row);
  if (page.querySelector("main .empty") || !next) { document.querySelector("main").replaceWith(page.querySelector("main")); for (const el of $$("main [data-flash]")) el.remove(); history.replaceState(null, "", url); }
  else if (had) next.querySelector("[data-away] button").focus({ preventScroll: true });
}
/** What was just switched on, such as a reaction, jumps up once. */
const pressed = (el) => $$('[aria-pressed="true"]', el), keyOf = (b) => `${b.name}=${b.value}`;
function pop(el, before) {
  if (!calm.matches) for (const b of pressed(el)) if (!before.has(keyOf(b))) (b.querySelector('[aria-hidden="true"]') ?? b).animate({ scale: [0.5, 1.4, 1], rotate: ["-12deg", "6deg", "0deg"] }, { duration: 380, easing: EASE });
}
/* Small things happen on the spot: the form is sent, and only the part it belongs to is replaced. data-live says which part that is. */
document.addEventListener("submit", async (e) => {
  const form = e.target, by = e.submitter, part = form.dataset.live, row = form.dataset.away && form.closest(form.dataset.away);
  if ((!part && !row) || e.defaultPrevented) return;
  e.preventDefault();
  if (form.ariaBusy === "true") return;
  form.ariaBusy = "true";
  const body = new URLSearchParams(new FormData(form));
  if (by?.name) body.set(by.name, by.value);
  try {
    const r = await fetch(form.action, { method: "POST", body, headers: { Accept: "text/html" } }), page = new DOMParser().parseFromString(await r.text(), "text/html");
    const said = page.querySelector("[data-flash]"), tell = () => { if (said) toast(said.textContent, said.dataset.flash === "done"); };
    if (!r.ok) { toast(page.querySelector("main p")?.textContent || tr("That didn't work")); form.ariaBusy = "false"; row?.dispatchEvent(new Event("back")); return; }
    if (row) { if (r.url.includes("/login")) location.href = r.url; else { countersOf(page); tell(); await takeOut(row, form.dataset.away, page, r.url); } return; }
    const now = document.querySelector(part), next = page.querySelector(part);
    if (!now || (!next && form.dataset.gone === undefined)) { location.href = r.url; return; }
    const again = by?.value;
    if (!next) await fold(now);
    else {
      for (const el of $$(part)) { const fresh = page.querySelector(part).cloneNode(true), before = numbers(el), on = new Set(pressed(el).map(keyOf)); el.replaceWith(fresh); pushable(fresh); pop(fresh, on); for (const [key, b] of numbers(fresh)) roll(b, before.get(key)?.textContent ?? "0"); if (el === now) ($$("button[value]", fresh).find((b) => b.value === again && !b.closest("details:not([open])")) ?? fresh.querySelector("summary, button"))?.focus({ preventScroll: true }); }
    }
    countersOf(page); tell();
  } catch { form.removeAttribute("data-live"); form.removeAttribute("data-away"); if (form.dataset.confirm) sure.add(form); form.requestSubmit(by); } // offline or something odd: the browser takes over
});

/* Whatever takes longer than a moment says so on its button. Downloads never leave the page, so it ends by itself, too. */
/* What is on its way isn't sent a second time by an impatient click or key. */
const sending = new Set();
document.addEventListener("submit", (e) => {
  const form = e.target;
  if (form.method !== "post" || form.target) return;
  if (sending.has(form)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
  setTimeout(() => { if (e.defaultPrevented) return; sending.add(form); setTimeout(() => sending.delete(form), 10_000); });
}, true);
document.addEventListener("submit", (e) => {
  const by = e.submitter;
  if (!by?.matches(".btn") || e.target.target || e.target.dataset.keycard !== undefined) return;
  setTimeout(() => { if (e.defaultPrevented || !by.isConnected) return; by.classList.add("working"); setTimeout(() => by.classList.remove("working"), 10_000); }, 300);
});
addEventListener("pageshow", () => { sending.clear(); for (const b of $$(".working")) b.classList.remove("working"); });

/* Close menus on outside click or Escape */
document.addEventListener("click", (e) => { for (const m of $$("details.menu[open]")) if (!m.contains(e.target)) m.open = false; });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  for (const m of $$("details.menu[open]")) { m.open = false; m.querySelector("summary").focus(); }
});

/* Folded parts of the forum list. The server reads the cookie, so they are closed from the start next time. */
for (const d of $$("details[data-fold]")) d.addEventListener("toggle", () => {
  const closed = $$("details[data-fold]:not([open])").map((x) => x.dataset.fold).join(".");
  document.cookie = `folded=${closed}; Path=/; SameSite=Lax; Max-Age=${closed ? 31536000 : 0}`;
});

/* Editor. With the finished text on show, public/rich.js takes over and keeps the text field up to date. */
const writers = new WeakMap(), richOf = (area) => { const w = writers.get(area); return w?.on ? w : null; };
/** Adds Markdown at the caret, or below everything else. */
function put(area, text, end = false) {
  const w = richOf(area), v = area.value, at = end ? v.length : area.selectionStart, before = v.slice(0, at);
  if (w) return w.add(text, end);
  insert(area, (end ? before && !before.endsWith("\n\n") ? "\n\n" : "" : "") + text, at, end ? at : area.selectionEnd);
}
const showEditor = (area) => (richOf(area)?.el ?? area).scrollIntoView({ block: "center" });
function insert(area, text, from = area.selectionStart, to = area.selectionEnd) {
  area.focus();
  area.setSelectionRange(from, to);
  // execCommand keeps the browser's undo history intact
  if (!document.execCommand("insertText", false, text)) area.setRangeText(text, from, to, "end");
  area.dispatchEvent(new Event("input", { bubbles: true }));
}
const wrap = (area, mark, sample) => {
  const s = area.selectionStart;
  const text = area.value.slice(s, area.selectionEnd) || sample;
  insert(area, mark + text + mark);
  area.setSelectionRange(s + mark.length, s + mark.length + text.length);
};
const lines = (area, prefix, sample) => {
  const s = area.value.lastIndexOf("\n", area.selectionStart - 1) + 1;
  const text = area.value.slice(s, area.selectionEnd) || sample;
  insert(area, text.split("\n").map((l) => prefix + l).join("\n"), s, area.selectionEnd);
};
const tools = {
  bold: (a) => wrap(a, "**", tr("bold text")),
  italic: (a) => wrap(a, "*", tr("italic text")),
  quote: (a) => lines(a, "> ", tr("Quote")),
  strike: (a) => wrap(a, "~~", tr("deleted text")),
  heading: (a) => lines(a, "# ", tr("Heading")),
  numbers: (a) => { const s = a.value.lastIndexOf("\n", a.selectionStart - 1) + 1; insert(a, (a.value.slice(s, a.selectionEnd) || tr("Item")).split("\n").map((l, i) => `${i + 1}. ${l}`).join("\n"), s, a.selectionEnd); },
  list: (a) => lines(a, "- ", tr("Item")),
  code: (a) => a.value.slice(a.selectionStart, a.selectionEnd).includes("\n") ? insert(a, "```\n" + a.value.slice(a.selectionStart, a.selectionEnd) + "\n```") : wrap(a, "`", tr("Code")),
  table: (a) => insert(a, `${a.value && !/\n$/.test(a.value.slice(0, a.selectionStart)) ? "\n\n" : ""}| ${tr("Name")} | ${tr("Value")} |\n| --- | --- |\n|  |  |\n|  |  |\n`),
  spoiler: (a) => {
    const text = a.value.slice(a.selectionStart, a.selectionEnd) || tr("Hidden text");
    const before = a.value.slice(0, a.selectionStart);
    insert(a, `${before && !before.endsWith("\n") ? "\n" : ""}::: spoiler ${tr("Spoiler")}\n${text}\n:::\n`);
  },
  link: (a) => {
    const s = a.selectionStart;
    const text = a.value.slice(s, a.selectionEnd) || tr("link text");
    insert(a, `[${text}](https://)`);
    a.setSelectionRange(s + text.length + 11, s + text.length + 11);
  },
};

/* Emoji: the list is only loaded when needed */
function emojiPicker(ed, area) {
  const button = ed.querySelector("[data-emoji]");
  let box;
  const close = () => { box.hidden = true; button.setAttribute("aria-expanded", "false"); };
  button.addEventListener("click", async () => {
    if (box && !box.hidden) return close();
    if (!box) {
      let all;
      try { all = (await import("/static/emoji.js")).default; } catch { return; }
      box = Object.assign(document.createElement("div"), { className: "emoji panel" });
      const find = Object.assign(document.createElement("input"), { type: "search", placeholder: tr("Find an emoji") });
      find.setAttribute("aria-label", tr("Find an emoji"));
      const list = document.createElement("div");
      for (const [sign, name] of all) {
        const b = Object.assign(document.createElement("button"), { type: "button", textContent: sign, title: name });
        b.setAttribute("aria-label", name);
        list.append(b);
      }
      find.addEventListener("input", () => { for (const b of list.children) b.hidden = !b.title.includes(find.value.trim().toLowerCase()); });
      find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); list.querySelector("button:not([hidden])")?.click(); } });
      list.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && !ed.querySelector(".preview:not([hidden])")) { close(); put(area, b.textContent); } });
      box.addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); button.focus(); } });
      box.append(find, list);
      ed.querySelector(".tools").after(box);
    }
    box.hidden = false; button.setAttribute("aria-expanded", "true");
    box.querySelector("input").focus();
  });
}

/* Images and files: choose, drag or paste */
async function smaller(file) {
  // Photos from phones are far larger than any screen. Animated pictures and drawings stay as they are.
  if (!/^image\/(jpeg|webp|heic|heif)$/.test(file.type) || file.size < 1_000_000) return file;
  try {
    const img = await createImageBitmap(file), scale = Math.min(1, 2560 / Math.max(img.width, img.height));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", 0.88));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}
function uploader(ed, area) {
  const button = ed.querySelector("[data-file]"), status = ed.querySelector("[data-status]"), limit = Number(document.body.dataset.upload);
  if (!limit) return;
  button.hidden = false;
  let busy = 0;
  area.form.addEventListener("submit", (e) => { if (busy) { e.preventDefault(); status.textContent = tr("Files are still being uploaded. One moment, please."); } });
  const add = async (list) => {
    let failed = "";
    busy++;
    for (const [i, original] of [...list].entries()) {
      status.textContent = tr("Uploading {0} ({1} of {2})…", original.name || tr("image"), i + 1, list.length);
      try {
        const file = await smaller(original);
        if (file.size > limit * 1048576) throw new Error(tr("“{0}” is larger than {1} MB.", file.name, limit));
        const r = await fetch(`/files?name=${encodeURIComponent(file.name || "image.png")}`, { method: "POST", body: file, headers: { Accept: "application/json", "Content-Type": "application/octet-stream" } });
        const answer = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(answer.error || tr("The upload failed."));
        const at = area.selectionStart, before = area.value.slice(0, at), w = richOf(area);
        if (w) w.add(answer.markdown, false, true); else insert(area, (before && !before.endsWith("\n") ? "\n" : "") + answer.markdown + "\n", at, at);
      } catch (e) { failed = e instanceof TypeError ? tr("The upload failed. Check your connection.") : e.message; }
    }
    busy--;
    status.textContent = failed || (richOf(area) ? "describe" in document.body.dataset ? tr("Added to your text. Pictures with a dashed frame still need a description: click them.") : tr("Added to your text. Click a picture to describe it for people who can't see it.") : tr("Added to your text. Write between the brackets what the picture shows, for people who can't see it. If it is only decoration, write a minus sign."));
  };
  button.addEventListener("click", () => {
    const pick = Object.assign(document.createElement("input"), { type: "file", multiple: true });
    pick.addEventListener("change", () => add(pick.files));
    pick.click();
  });
  // The box around both ways of writing listens, so it doesn't matter which one is on show
  ed.addEventListener("paste", (e) => { if (e.clipboardData.files.length && !e.clipboardData.types.includes("text/plain")) { e.preventDefault(); add([...e.clipboardData.files]); } });
  ed.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); ed.classList.add("drop"); } });
  for (const stop of ["dragleave", "drop"]) ed.addEventListener(stop, () => ed.classList.remove("drop"));
  ed.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });
}

/*
 * Drafts: at once in this browser, a moment later on the server for all devices.
 * The newer one wins. If the server has none although it once did, the text was sent or deleted elsewhere.
 */
// The server says which text has arrived. Only then the copy here can go: after an error or a login in between it is still needed.
const arrived = /(?:^|; )sent=([\w-]+)/.exec(document.cookie)?.[1];
if (arrived) { store.set(draftKey(arrived), ""); document.cookie = "sent=; Path=/; Max-Age=0"; }
async function drafts(area, status) {
  const name = area.dataset.draft, key = draftKey(name), title = area.form.querySelector("#f-title");
  const read = () => { const v = store.get(key); try { const d = JSON.parse(v); if (d && typeof d === "object") return d; } catch { /* older format */ } return v ? { body: v, title: "", at: 0 } : null; };
  const write = (d) => store.set(key, d && (d.body || d.title) ? JSON.stringify(d) : "");
  const now = () => ({ body: area.value, title: title?.value ?? "", at: Date.now() });
  let timer, later, touched = false, last = Promise.resolve();
  const send = (d) => last = last.then(async () => {
    try {
      const r = await fetch("/api/draft", { method: "POST", body: new URLSearchParams({ key: name, title: d.title, body: d.body }), headers: { Accept: "application/json" } });
      if (!r.ok) return;
      const { updated_at } = await r.json();
      const mine = read();
      if (mine && mine.at === d.at) write({ ...mine, at: updated_at, synced: true });
      if (updated_at) status.replaceChildren(tick(), tr("Draft saved"));
    } catch { /* offline: stays in this browser */ }
  });
  const changed = () => {
    touched = true;
    clearTimeout(timer); timer = setTimeout(() => write(now()), 400);
    clearTimeout(later); later = setTimeout(() => { const d = now(); write(d); send(d); }, 2500);
  };
  area.addEventListener("input", changed);
  title?.addEventListener("input", changed);
  area.form.addEventListener("submit", (e) => {
    if (e.defaultPrevented) return;
    clearTimeout(timer); clearTimeout(later); write(now());
  });
  // Something is being changed: the text that is there stays, and the one that was never saved is offered
  if (area.value || title?.value) {
    let d = read();
    try { const r = await fetch(`/api/draft?key=${name}`, { headers: { Accept: "application/json" } }), theirs = r.ok ? await r.json() : {}; if (d?.synced && r.ok && !theirs.updated_at) { store.set(key, ""); d = null; } else if (theirs.updated_at > (d?.at ?? 0)) d = theirs; } catch { /* offline: the copy here counts */ }
    if (!d?.body || d.body === area.value) return;
    const note = document.createElement("p"), take = document.createElement("button");
    note.className = "note"; note.setAttribute("role", "status"); take.type = "button"; take.className = "btn quiet small"; take.textContent = tr("Take the unsaved text");
    take.addEventListener("click", () => { area.value = d.body; if (title && d.title) title.value = d.title; area.dispatchEvent(new Event("filled")); area.dispatchEvent(new Event("input", { bubbles: true })); note.remove(); area.focus(); });
    note.append(tr("There is a text here that you wrote but didn't save."), " ", take);
    area.closest("[data-editor]").before(note);
    return;
  }
  const show = (d) => { if (touched || area.value) return; area.value = d?.body ?? ""; if (title && !title.value) title.value = d?.title ?? ""; area.dispatchEvent(new Event("filled")); };
  const mine = read();
  try {
    const r = await fetch(`/api/draft?key=${name}`, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error();
    const theirs = await r.json();
    if (theirs.updated_at && theirs.updated_at >= (mine?.at ?? 0)) { show(theirs); if (!touched) write({ body: theirs.body, title: theirs.title, at: theirs.updated_at, synced: true }); }
    else if (mine?.synced && !theirs.updated_at) { if (!touched) store.set(key, ""); }
    else show(mine);
  } catch { show(mine); }
}

/* Lists to sort with the mouse: the card is lifted, the others make room, and it settles where they left a gap. Everywhere the arrows do the same. */
function liftable(li, done) {
  li.classList.add("grab");
  li.addEventListener("dragstart", (e) => e.preventDefault()); // links and pictures would be dragged by themselves
  li.addEventListener("pointerdown", (e) => {
    if (e.button || e.pointerType !== "mouse" || e.target.closest("input, textarea, select, button") || e.target.closest(".grab") !== li) return;
    const list = li.parentElement, peers = [...list.children], from = peers.indexOf(li), x0 = e.clientX, y0 = e.clientY + scrollY;
    if (peers.length < 2 || list.classList.contains("sorting")) return;
    let on = false, to = from, y = e.clientY, box, frame;
    const start = () => {
      on = true; box = peers.map((p) => { const r = p.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY, mid: (r.top + r.bottom) / 2 + scrollY }; });
      li.setPointerCapture(e.pointerId); getSelection().removeAllRanges(); li.classList.add("lift"); list.classList.add("sorting"); list.closest(".tree")?.classList.add("moving");
      frame = requestAnimationFrame(edge);
    };
    const edge = () => { const way = y < 70 ? -9 : y > innerHeight - 50 ? 9 : 0; if (way) { scrollBy(0, way); follow(); } frame = requestAnimationFrame(edge); }; // the page scrolls along
    const follow = () => {
      const by = y + scrollY - y0, top = box[from].top + by, bottom = box[from].bottom + by, size = from + 1 < box.length ? box[from + 1].top - box[from].top : box[from].bottom - box[from - 1].bottom;
      to = from; li.style.translate = `0 ${by}px`;
      peers.forEach((p, i) => { const way = i > from && bottom > box[i].mid ? -1 : i < from && top < box[i].mid ? 1 : 0; to -= way; if (i !== from) p.style.translate = way ? `0 ${way * size}px` : ""; });
    };
    const move = (m) => { y = m.clientY; if (!on) { if (Math.hypot(m.clientX - x0, y + scrollY - y0) < 5) return; start(); } follow(); };
    const end = async (keep) => {
      stop.abort(); cancelAnimationFrame(frame);
      if (!on) return;
      const no = (c) => { c.preventDefault(); c.stopPropagation(); }; // letting go is not a click
      addEventListener("click", no, true); setTimeout(() => removeEventListener("click", no, true));
      if (!keep) { to = from; for (const p of peers) if (p !== li) p.style.translate = ""; }
      li.classList.replace("lift", "settle"); li.style.translate = `0 ${to > from ? box[to].bottom - box[from].bottom : box[to].top - box[from].top}px`;
      await wait(200);
      list.classList.remove("sorting"); li.classList.remove("settle"); list.closest(".tree")?.classList.remove("moving"); for (const p of peers) p.style.translate = "";
      if (to === from) return;
      if (to > from) peers[to].after(li); else peers[to].before(li);
      done?.(to, from);
    };
    const stop = new AbortController(), at = { signal: stop.signal };
    addEventListener("pointermove", move, at); addEventListener("pointerup", () => end(true), at); addEventListener("pointercancel", () => end(false), at);
    addEventListener("keydown", (k) => { if (k.key === "Escape" && on) { k.preventDefault(); end(false); } }, at);
  });
}

/* Albums and downloads: pictures and files with captions, in an order of one's own */
async function smallCopy(file) {
  const side = 640, img = await createImageBitmap(file), scale = side / Math.max(img.width, img.height);
  if (scale >= 1 || file.type === "image/gif") return null;
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(img.width * scale)), height: Math.max(1, Math.round(img.height * scale)) }), pen = canvas.getContext("2d");
  pen.imageSmoothingQuality = "high"; pen.drawImage(img, 0, 0, canvas.width, canvas.height);
  const as = (type) => new Promise((ok) => canvas.toBlob(ok, type, 0.82));
  let blob = await as("image/webp");
  if (blob?.type !== "image/webp") { pen.globalCompositeOperation = "destination-over"; pen.fillStyle = "#fff"; pen.fillRect(0, 0, canvas.width, canvas.height); blob = await as("image/jpeg"); } // no WebP in this browser, and JPEG can't be transparent
  return blob;
}
for (const box of $$("[data-attach]")) {
  const list = box.querySelector("ul"), drop = box.querySelector(".drop"), status = box.querySelector("[data-status]"), pictures = box.dataset.attach === "pictures", max = Number(box.dataset.max), limit = Number(document.body.dataset.upload);
  const button = (text, sign, act) => { const b = Object.assign(document.createElement("button"), { type: "button", className: "act", textContent: sign, title: text }); b.setAttribute("aria-label", text); b.addEventListener("click", act); return b; };
  const arm = (li) => {
    const row = Object.assign(document.createElement("div"), { className: "moves" });
    const move = (way) => (e) => { const to = way < 0 ? li.previousElementSibling : li.nextElementSibling; if (!to) return; shift([li, to], () => { if (way < 0) to.before(li); else to.after(li); }); e.currentTarget.focus(); };
    row.append(button(tr("Move forward"), "↑", move(-1)), button(tr("Move back"), "↓", move(1)), button(tr("Take out"), "✕", () => { const next = li.nextElementSibling ?? li.previousElementSibling; li.querySelector('[name="item"]')?.remove(); fold(li); (next?.querySelector("button") ?? drop?.querySelector("button"))?.focus(); }));
    li.querySelector('[name="drop"]')?.closest("label").remove(); li.append(row);
    const note = li.querySelector('[name^="note-"]'), plain = li.querySelector('[name^="plain-"]'), dim = () => { note.disabled = plain.checked; };
    if (plain) { plain.addEventListener("change", dim); dim(); }
    liftable(li);
  };
  for (const li of list.children) arm(li);
  if (!drop || !limit) continue;
  drop.hidden = false;
  let busy = 0;
  const send = async (file, query) => {
    const r = await fetch(`/files?${new URLSearchParams(query)}`, { method: "POST", body: file, headers: { Accept: "application/json", "Content-Type": "application/octet-stream" } }), answer = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(answer.error || tr("The upload failed."));
    return answer;
  };
  const row = (f, src) => {
    const li = document.createElement("li"), text = document.createElement("div"), key = Object.assign(document.createElement("input"), { type: "hidden", name: "item", value: f.key });
    li.append(src ? Object.assign(document.createElement("img"), { src, alt: "" }) : Object.assign(document.createElement("span"), { className: "kind", textContent: f.name.split(".").pop().slice(0, 5) }), text);
    text.append(Object.assign(document.createElement("b"), { textContent: f.name }), key);
    if (pictures) { const must = "describe" in document.body.dataset, note = Object.assign(document.createElement("input"), { name: `note-${f.key}`, maxLength: 200, required: must, placeholder: must ? tr("What the picture shows") : tr("Caption (optional)") }), plain = Object.assign(document.createElement("label"), { className: "check" }); note.setAttribute("aria-label", tr("Caption of {0}", f.name)); plain.append(Object.assign(document.createElement("input"), { type: "checkbox", name: `plain-${f.key}` }), " " + tr("Only decoration")); text.append(note, plain); }
    li.classList.add("fresh"); list.append(li); arm(li);
  };
  const add = async (chosen) => {
    let failed = "", done = 0;
    busy++;
    for (const [i, original] of [...chosen].entries()) {
      if (list.children.length >= max) { failed = tr("{0} are enough. The others were left out.", max); break; }
      status.textContent = tr("Uploading {0} ({1} of {2})…", original.name || tr("image"), i + 1, chosen.length);
      try {
        if (pictures && !original.type.startsWith("image/")) throw new Error(tr("“{0}” is not a picture.", original.name));
        const file = pictures ? await smaller(original) : original;
        if (file.size > limit * 1048576) throw new Error(tr("“{0}” is larger than {1} MB.", file.name, limit));
        const f = await send(file, { name: file.name || "image.png" });
        let src = f.image ? f.href : "";
        if (f.image) try { const small = await smallCopy(file); if (small) src = (await send(small, { name: "small.webp", small: f.key })).href; } catch { /* the big one does it, too */ }
        row(f, src); done++;
      } catch (e) { failed = e instanceof TypeError ? tr("The upload failed. Check your connection.") : e.message; }
    }
    busy--;
    status.textContent = failed || tr("Added: {0}", done);
  };
  drop.querySelector("[data-add]").addEventListener("click", () => {
    const pick = Object.assign(document.createElement("input"), { type: "file", multiple: true, ...(pictures ? { accept: "image/*" } : {}) });
    pick.addEventListener("change", () => add(pick.files)); pick.click();
  });
  box.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); box.classList.add("over"); } });
  for (const stop of ["dragleave", "drop"]) box.addEventListener(stop, () => box.classList.remove("over"));
  box.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });
  box.closest("form").addEventListener("submit", (e) => { if (busy) { e.preventDefault(); status.textContent = tr("Files are still being uploaded. One moment, please."); status.scrollIntoView({ block: "center" }); } });
}

/* One picture of an album: the arrow keys turn the page */
if (document.querySelector("[data-viewer]")) document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest("input, textarea, select")) return;
  const to = (document.dir === "rtl" ? { ArrowLeft: "next", ArrowRight: "prev" } : { ArrowLeft: "prev", ArrowRight: "next" })[e.key];
  if (to) document.querySelector(`[data-viewer] a[rel="${to}"]`)?.click();
});

for (const ed of $$("[data-editor]")) {
  const area = ed.querySelector("textarea");
  const preview = ed.querySelector(".preview");
  const toggle = ed.querySelector("[data-preview]");
  ed.querySelector(".tools").hidden = false;
  for (const b of $$("[data-md]", ed)) b.addEventListener("click", () => { const w = richOf(area); if (w) w.run(b.dataset.md); else if (!area.hidden) tools[b.dataset.md](area); });
  ed.querySelector(".tools").addEventListener("mousedown", (e) => { if (richOf(area) && e.target.closest("[data-md]")) e.preventDefault(); }); // keeps the selection
  area.addEventListener("keydown", (e) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const tool = { b: "bold", i: "italic", k: "link" }[e.key.toLowerCase()];
    if (tool) { e.preventDefault(); tools[tool](area); }
    if (e.key === "Enter") { e.preventDefault(); area.form.requestSubmit(); }
  });
  toggle.addEventListener("click", async () => {
    const show = preview.hidden;
    if (show) {
      try {
        const r = await fetch("/api/preview", { method: "POST", body: new URLSearchParams({ body: area.value }), headers: { Accept: "application/json" } });
        if (!r.ok) throw new Error();
        preview.innerHTML = (await r.json()).html || `<p>${tr("Nothing written yet.")}</p>`; // already escaped by the server
      } catch { preview.textContent = tr("The preview can't be loaded right now."); }
    }
    preview.hidden = !show; area.hidden = show;
    toggle.setAttribute("aria-pressed", String(show));
    toggle.textContent = show ? tr("Keep writing") : tr("Preview");
    if (!show) area.focus();
  });

  const change = ed.querySelector("[data-rich]");
  const label = () => { const on = !!richOf(area); change.hidden = false; toggle.hidden = on; change.textContent = on ? "Markdown" : tr("Show finished text"); change.title = on ? tr("Write with Markdown signs") : ""; };
  Promise.all([import("/static/rich.js"), import("/static/suggest.js")]).then(([{ rich }, { suggest }]) => {
    const w = rich(ed, area, tr);
    writers.set(area, w);
    suggest(ed, area, () => w, tr, ed.dataset.editor === "mentions");
    const busy = document.activeElement === area;
    if (!store.get("editor:plain") && !(busy && area.selectionEnd < area.value.length) && preview.hidden) { w.turn(true); if (busy && w.on) { w.end(); } }
    label();
    change.addEventListener("click", () => {
      if (!preview.hidden) toggle.click();
      const to = !w.on;
      if (!w.turn(to)) { ed.querySelector("[data-status]").textContent = tr("This text has Markdown that can't be shown here without changing it. Please go on this way."); return; }
      store.set("editor:plain", to ? "" : "1");
      label(); (to ? w.el : area).focus();
    });
    area.addEventListener("filled", label);
  }, () => { /* an old browser: the text field does everything */ });

  emojiPicker(ed, area);
  uploader(ed, area);
  if (area.dataset.draft) drafts(area, ed.querySelector("[data-status]"));
}
/* "Reply" goes to the text field, so that one can write at once */
document.addEventListener("click", (e) => {
  const a = e.target.closest?.('a[href="#reply"]'), area = document.querySelector("#reply textarea");
  if (!a || !area || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  showEditor(area);
  (richOf(area)?.el ?? area).focus({ preventScroll: true });
});

/* Quote without reloading */
document.addEventListener("click", async (e) => {
  const a = e.target.closest?.("[data-quote]"), area = document.querySelector("#reply textarea");
  if (!a || !area || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  try {
    const r = await fetch(`/api/quote/${a.dataset.quote}`, { headers: { Accept: "application/json" } });
    const { text } = await r.json();
    if (!r.ok || !text) throw new Error();
    put(area, text, true);
    showEditor(area);
  } catch { location.href = a.href; }
});

/* Quote only the selected part */
const quoteButton = document.querySelector("#reply textarea") && document.body.appendChild(Object.assign(document.createElement("button"), { type: "button", className: "btn quote-part", textContent: tr("Quote this"), hidden: true }));
if (quoteButton) {
  let part;
  document.addEventListener("selectionchange", () => {
    const s = getSelection(), text = s.toString().trim();
    const prose = s.rangeCount && s.anchorNode?.parentElement?.closest(".post .prose");
    const link = prose && prose.contains(s.focusNode) && prose.closest(".post").querySelector("[data-quote]");
    quoteButton.hidden = !text || !link;
    if (quoteButton.hidden) return;
    const box = s.getRangeAt(0).getBoundingClientRect(), post = prose.closest(".post");
    part = { text, id: link.dataset.quote, name: post.querySelector("header .user").textContent };
    quoteButton.style.left = Math.max(8, Math.min(box.left, innerWidth - 130)) + "px";
    quoteButton.style.top = Math.min(innerHeight - 50, box.bottom + 8) + "px";
  });
  quoteButton.addEventListener("pointerdown", (e) => e.preventDefault()); // keeps the selection
  quoteButton.addEventListener("click", () => {
    const area = document.querySelector("#reply textarea");
    put(area, `> @${part.name} [wrote](/post/${part.id}):\n>\n${part.text.split("\n").map((l) => "> " + l).join("\n")}\n\n`, true);
    if (!richOf(area)) getSelection().removeAllRanges();
    showEditor(area);
  });
}

/* Pictures in posts open large on top of the page. Without the script, the link leads to the picture. */
let large, shots = [], shot = 0;
/* The picture in the middle is sharp, its neighbours wait at the sides, smaller and out of focus */
function showShot(i) {
  const n = shots.length, [text, original] = large.querySelectorAll(".caption > *");
  shot = (i + n) % n;
  [...large.firstElementChild.children].forEach((img, k) => {
    const half = Math.floor((n - 1) / 2), at = ((k - shot + half + n) % n) - half, a = shots[k]; // the shorter way round
    img.dataset.at = Math.abs(at) < 2 ? at : at < 0 ? "before" : "after";
    if (Math.abs(at) < 2 && !img.src) img.src = a.href;
    img.alt = at ? "" : a.querySelector("img").alt;
  });
  text.textContent = shots[shot].querySelector("img").alt; original.href = shots[shot].href;
  for (const b of large.querySelectorAll("[data-step]")) b.hidden = n < 2;
}
function makeLarge() {
  large = Object.assign(document.createElement("dialog"), { className: "large" });
  large.setAttribute("aria-label", tr("Picture"));
  const button = (text, label, act) => { const b = Object.assign(document.createElement("button"), { type: "button", textContent: text, title: label, onclick: act }); b.setAttribute("aria-label", label); return b; };
  const back = button("‹", tr("Previous picture"), () => showShot(shot - 1)), next = button("›", tr("Next picture"), () => showShot(shot + 1));
  back.dataset.step = "-1"; next.dataset.step = "1";
  const foot = Object.assign(document.createElement("div"), { className: "caption" }), cards = Object.assign(document.createElement("div"), { className: "shots" });
  cards.addEventListener("click", (e) => { if (e.target === cards) large.close(); const at = Number(e.target.dataset.at); if (at) showShot(shot + at); });
  foot.append(document.createElement("p"), Object.assign(document.createElement("a"), { textContent: tr("Open original"), target: "_blank", rel: "noopener" }));
  large.append(cards, back, next, button("×", tr("Close"), () => large.close()), foot);
  large.addEventListener("click", (e) => { if (e.target === large) large.close(); });
  large.addEventListener("keydown", (e) => { const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key] * (document.dir === "rtl" ? -1 : 1); if (step && shots.length > 1) { e.preventDefault(); showShot(shot + step); } });
  let x = null;
  large.addEventListener("touchstart", (e) => { x = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  large.addEventListener("touchend", (e) => { const d = x === null ? 0 : e.changedTouches[0].clientX - x; if (Math.abs(d) > 60 && shots.length > 1) showShot(shot - Math.sign(d) * (document.dir === "rtl" ? -1 : 1)); }, { passive: true });
  document.body.append(large);
}
document.addEventListener("click", (e) => {
  const a = e.target.closest?.(".prose a.pic");
  if (!a?.querySelector("img") || e.metaKey || e.ctrlKey || e.shiftKey || a.closest("[contenteditable]")) return;
  e.preventDefault();
  if (!large) makeLarge();
  shots = $$("a.pic", a.closest(".prose")).filter((x) => x.querySelector("img"));
  large.firstElementChild.replaceChildren(...shots.map(() => document.createElement("img"))); large.classList.toggle("several", shots.length > 1);
  showShot(shots.indexOf(a));
  large.showModal();
});

/* Videos are loaded after a click, not before */
document.addEventListener("click", (e) => {
  const box = e.target.closest?.("[data-video] a")?.parentElement;
  if (!box || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  const [kind, id] = box.dataset.video.split(":");
  const frame = Object.assign(document.createElement("iframe"), {
    src: kind === "youtube" ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1` : `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1`,
    title: box.querySelector("a").textContent, allow: "autoplay; fullscreen; picture-in-picture", allowFullscreen: true, referrerPolicy: "strict-origin-when-cross-origin",
  });
  box.replaceChildren(frame);
  frame.focus();
});

async function similar(q) {
  try { const r = await fetch(`/api/similar?q=${encodeURIComponent(q)}`, { headers: { Accept: "application/json" } }); return r.ok ? await r.json() : []; } catch { return []; /* not important */ }
}

/* Search field at the top: topics that fit, while somebody types */
const find = document.querySelector('.find[action="/search"]');
if (find) {
  const q = find.elements.q, list = Object.assign(document.createElement("ul"), { className: "fitting panel", hidden: true }), said = Object.assign(document.createElement("p"), { className: "sr" });
  list.setAttribute("aria-label", tr("Suggestions")); said.setAttribute("role", "status"); find.append(list, said);
  let timer, asked = "";
  const look = async () => {
    const text = q.value.trim();
    if (text !== asked) {
      asked = text;
      const hits = text.length > 2 ? await similar(text) : [];
      if (asked !== text) return;
      list.replaceChildren(...hits.map((t) => { const li = document.createElement("li"), a = Object.assign(document.createElement("a"), { href: t.href, textContent: t.title }); a.append(Object.assign(document.createElement("small"), { textContent: t.note })); li.append(a); return li; }));
      said.textContent = hits.length ? tr("Suggestions: {0}", hits.length) : "";
    }
    list.hidden = !list.children.length || !find.contains(document.activeElement);
  };
  q.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(look, 300); });
  q.addEventListener("focus", () => { if (asked) look(); });
  list.addEventListener("pointerdown", (e) => e.preventDefault()); // the field keeps the focus, or the list would be gone before the click
  find.addEventListener("focusout", (e) => { if (!find.contains(e.relatedTarget)) list.hidden = true; });
  find.addEventListener("keydown", (e) => {
    if (list.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); q.focus(); list.hidden = true; return; }
    const way = { ArrowDown: 1, ArrowUp: -1 }[e.key], stops = [q, ...$$("a", list)];
    if (way) { e.preventDefault(); stops[(stops.indexOf(document.activeElement) + way + stops.length) % stops.length].focus(); }
  });
}

/* Keys for getting around. They can be turned off, because single letters get in the way of those who speak to their computer. */
const ROWS = ".topics > li, .forums > li, .post, .hits > li, .inbox li, .people.one > li";
function showKeys() {
  const box = Object.assign(document.createElement("dialog"), { className: "sure keys" }), title = Object.assign(document.createElement("h2"), { id: "keys-title", textContent: tr("Keyboard shortcuts") }), list = document.createElement("dl");
  for (const [key, text] of [["/", tr("Search")], ["J", tr("Next entry")], ["K", tr("Previous entry")], ["?", tr("Keyboard shortcuts")]]) {
    const dt = document.createElement("dt"); dt.append(Object.assign(document.createElement("kbd"), { textContent: key }));
    list.append(dt, Object.assign(document.createElement("dd"), { textContent: text }));
  }
  const label = Object.assign(document.createElement("label"), { className: "check" }), on = Object.assign(document.createElement("input"), { type: "checkbox", checked: store.get("keys") !== "off" });
  on.addEventListener("change", () => store.set("keys", on.checked ? "" : "off"));
  label.append(on, ` ${tr("Use keyboard shortcuts on this device")}`);
  box.setAttribute("aria-labelledby", title.id);
  box.append(title, list, label, Object.assign(document.createElement("button"), { type: "button", className: "btn quiet", textContent: tr("Close"), onclick: () => box.close() }));
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  box.addEventListener("close", () => box.remove());
  document.body.append(box); box.showModal();
}
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || store.get("keys") === "off" || e.target.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
  if (e.key === "/") { const field = document.querySelector(".find input"); if (field) { e.preventDefault(); field.focus(); } return; }
  if (e.key === "?") { e.preventDefault(); return showKeys(); }
  const way = { j: 1, k: -1 }[e.key];
  if (!way) return;
  const rows = $$(ROWS).filter((r) => r.offsetParent), now = rows.findIndex((r) => r.contains(document.activeElement));
  // Without a chosen one, start with what is on the screen
  const row = rows[now < 0 ? rows.findIndex((r) => r.getBoundingClientRect().bottom > 80) : now + way];
  if (!row) return;
  e.preventDefault();
  (row.querySelector("h3 a, .meta a") ?? row.querySelector("a"))?.focus({ preventScroll: true });
  row.scrollIntoView({ block: row.matches(".post") ? "start" : "nearest" });
});
if (matchMedia("(hover: hover)").matches) document.querySelector(".base")?.append(Object.assign(document.createElement("button"), { type: "button", className: "plain", textContent: tr("Keyboard shortcuts"), onclick: showKeys }));

/* On phones, what stands beside the forums on wide screens would make the page several screens longer */
const beside = matchMedia("(max-width: 700px)").matches ? $$(".split > aside").filter((x) => x.children.length && !(location.hash && x.querySelector(`#${CSS.escape(location.hash.slice(1))}`))) : [];
if (beside.length) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "btn quiet unfold", textContent: tr("Show more on this page") });
  for (const x of beside) x.hidden = true;
  b.addEventListener("click", () => { for (const x of beside) x.hidden = false; b.remove(); beside[0].tabIndex = -1; beside[0].focus({ preventScroll: true }); });
  beside[0].before(b);
}

/* New topic: similar topics, questions of the chosen forum, local time */
const topicForm = document.querySelector("[data-topic-form]");
if (topicForm) {
  const title = topicForm.querySelector("#f-title"), box = topicForm.querySelector(".similar");
  let timer, asked = "";
  const look = async () => {
    const q = title.value.trim();
    if (q === asked) return;
    asked = q;
    const list = q.length > 5 ? await similar(q) : [];
    if (asked !== q) return;
    box.hidden = !list.length;
    box.replaceChildren(...(list.length ? [Object.assign(document.createElement("p"), { textContent: tr("Maybe this was already discussed:") }), Object.assign(document.createElement("ul"), {})] : []));
    for (const t of list) {
      const a = Object.assign(document.createElement("a"), { href: t.href, target: "_blank", textContent: t.title });
      const li = document.createElement("li");
      li.append(a, ` ${t.note}`);
      box.lastChild.append(li);
    }
  };
  title.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(look, 500); });
  topicForm.querySelector("#f-forum").addEventListener("change", (e) => {
    if (topicForm.elements.scheduled) return;
    const area = topicForm.querySelector("[data-draft]"); // the text travels as a draft
    if (area) store.set(draftKey(area.dataset.draft), area.value || title.value ? JSON.stringify({ body: area.value, title: title.value, at: Date.now() }) : "");
    location.href = `/new-topic?forum=${e.target.value}`;
  });
}

/* Times for publishing and locking: people think in their own time zone */
for (const at of $$("input[type=datetime-local][name=at]")) {
  const zone = (d) => { at.form.elements.tz.value = d.getTimezoneOffset(); };
  const label = at.form.querySelector("label[for=f-at]"); label.textContent = label.textContent.replace("UTC", tr("your local time"));
  if (at.value) { const d = new Date(at.value + "Z"); zone(d); at.value = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
  at.addEventListener("input", () => { if (at.value) zone(new Date(at.value)); });
}

/* Avatar and cover: crop in the browser, which also strips metadata. Animated avatars stay as they are, the server cleans them */
for (const [id, width, height] of [["avatar", 256, 256], ["cover", 1200, 300]]) {
  const file = document.querySelector(`#${id}`);
  file?.addEventListener("change", async () => {
    const status = file.parentElement.querySelector("[role=status]");
    const chosen = file.files[0], gif = file.dataset.gif && chosen?.type === "image/gif";
    if (!chosen) return;
    try {
      if (gif && chosen.size > file.dataset.gif * 1048576) throw new Error(tr("“{0}” is larger than {1} MB.", chosen.name, file.dataset.gif));
      status.textContent = tr("Uploading…");
      const img = await createImageBitmap(chosen);
      const scale = Math.min(img.width / width, img.height / height), w = width * scale, h = height * scale;
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      canvas.getContext("2d").drawImage(img, (img.width - w) / 2, (img.height - h) / 2, w, h, 0, 0, width, height);
      const blob = gif ? chosen : await new Promise((ok) => canvas.toBlob(ok, "image/webp", 0.85));
      const r = await fetch(`/account/${id}`, { method: "POST", body: blob, headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error((await r.json()).error);
      location.reload();
    } catch (err) { status.textContent = err.message || tr("This image can't be used."); }
  });
}

/* Admin, Style: show the choice right away, and upload logo, icon and font */
const look = document.querySelector("[data-look]");
if (look) {
  const own = look.querySelector(".colors"), hint = own.nextElementSibling;
  const show = () => {
    own.hidden = hint.hidden = look.elements.accent.value !== "own";
    document.documentElement.dataset.accent = look.elements.accent.value;
    let link = document.querySelector("[data-look-css]");
    if (!link) { link = Object.assign(document.createElement("link"), { rel: "stylesheet" }); link.dataset.lookCss = ""; document.head.append(link); }
    link.href = `/admin/style/preview.css?${new URLSearchParams(new FormData(look))}`;
  };
  let wait;
  look.addEventListener("input", () => { clearTimeout(wait); wait = setTimeout(show, 120); });
  own.hidden = hint.hidden = look.elements.accent.value !== "own";
}
/* Admin, Email design: the preview follows what is chosen */
const letter = document.querySelector("[data-letter]");
if (letter) {
  const view = document.querySelector("[data-letter-view]"), frame = document.querySelector("iframe.letter"), own = letter.querySelector(".colors");
  const colors = () => { own.hidden = letter.elements.mailColors.value !== "own"; };
  const show = () => {
    const q = new URLSearchParams([...new FormData(letter), ...new FormData(view), ["look", "1"]]);
    frame.contentWindow.location.replace(`/admin/mail/design/preview?${q}`); // no entry in the history of the browser
  };
  let wait;
  const soon = () => { colors(); clearTimeout(wait); wait = setTimeout(show, 200); };
  letter.addEventListener("input", soon); view.addEventListener("input", soon);
  view.hidden = false; colors();
}
for (const box of $$("[data-asset]")) {
  const file = box.querySelector("input"), status = box.querySelector("[role=status]");
  file.addEventListener("change", async () => {
    let body = file.files[0];
    if (!body) return;
    try {
      status.textContent = tr("Uploading…");
      if (["icon", "bot"].includes(box.dataset.asset)) {
        const img = await createImageBitmap(body), side = Math.min(img.width, img.height);
        const canvas = Object.assign(document.createElement("canvas"), { width: 512, height: 512 });
        canvas.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 512, 512);
        body = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
      }
      const r = await fetch(box.dataset.to ?? `/admin/style/${box.dataset.asset}`, { method: "POST", body, headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error((await r.json()).error);
      location.reload();
    } catch (e) { status.textContent = e.message || tr("This image can't be used."); }
  });
}

/* Labels: no more than three */
const pick = document.querySelector(".pick");
if (pick) {
  const limit = () => { const full = $$("input:checked", pick).length >= 3; for (const i of $$("input[type=checkbox]", pick)) i.disabled = full && !i.checked; };
  pick.addEventListener("change", limit); limit();
}

/* Prepared replies: choosing one puts it where the caret is */
for (const list of $$("[data-prepared]")) {
  const area = list.form.querySelector(".editor textarea");
  list.form.querySelector("[name=insert]")?.remove();
  list.addEventListener("change", () => { const { text } = list.selectedOptions[0].dataset; list.value = ""; if (text && area) put(area, text); });
}

/* Warning: a template fills in the form, but never replaces what somebody wrote */
for (const templates of $$("[data-templates]")) {
  const { form } = templates, set = () => templates.selectedOptions[0]?.dataset ?? {}, fill = form.querySelector("[name=fill]");
  let before = set().text ?? "";
  if (fill) fill.hidden = true;
  templates.addEventListener("change", () => {
    const { text, points, days } = set(), { reason } = form.elements;
    if (!reason.value.trim() || reason.value === before) reason.value = text;
    if (fill) { form.elements.points.value = points; form.elements.days.value = days; form.elements.filled.value = templates.value; }
    before = text;
  });
}

/* All boxes of a form at once, and none if all are chosen already */
for (const button of $$("[data-choose]")) {
  const boxes = [...button.form.elements].filter((x) => x.type === "checkbox"), all = () => boxes.every((x) => x.checked);
  button.hidden = false;
  button.addEventListener("click", () => { const on = !all(); for (const x of boxes) x.checked = on; });
}

/* Links to copy: select everything at once */
document.addEventListener("focusin", (e) => { if (e.target.matches("input[readonly]")) e.target.select(); });

/* Header counters and new posts. The server says that something changed, then the page asks what. */
// Guests only hear about new posts in the topic they are reading
if ("user" in document.body.dataset || Number(document.body.dataset.last)) {
  const { topic } = document.body.dataset;
  let last = Number(document.body.dataset.last) || 0; // 0 = not on the last page
  const live = document.querySelector(".live"), list = document.querySelector("main [data-posts]"); // the page itself says with the same word how posts look
  /* An open conversation. New messages only come in while its end can be seen, because they count as read then. */
  const talk = document.querySelector("[data-talk]"), shown = () => $$(":scope > [id]", talk), idOf = (el) => Number(el?.id.slice(1)) || 0;
  const atEnd = () => talk && talk.getBoundingClientRect().bottom <= innerHeight;
  const more = async () => {
    const before = idOf(shown().at(-1)), r = await fetch(`/api/messages/${talk.dataset.talk}?from=${idOf(shown().at(-30) ?? shown()[0])}`, { headers: { Accept: "application/json" } });
    if (!r.ok || r.redirected) return false;
    const page = document.createElement("template"), end = talk.getBoundingClientRect().bottom;
    page.innerHTML = (await r.json()).html; // rendered and escaped by the server
    const parts = [...page.content.children];
    for (const el of $$(":scope > .read-to", talk)) el.remove();
    parts.forEach((el, i) => {
      if (el.id && idOf(el) > idOf(shown().at(-1))) { el.classList.add("fresh"); talk.append(el); }
      else if (!el.id) document.getElementById(parts[i - 1]?.id)?.after(el);
    });
    scrollBy({ top: talk.getBoundingClientRect().bottom - end, behavior: "instant" }); // whoever is writing stays where they are
    return idOf(shown().at(-1)) > before;
  };
  let busy = false;
  const check = async () => {
    if (document.hidden || busy) return;
    busy = true;
    try {
      const ask = async () => {
        const r = await fetch("/api/status" + (topic && last ? `?topic=${topic}&after=${last}` : atEnd() ? `?talk=${talk.dataset.talk}&after=${idOf(shown().at(-1))}` : ""), { headers: { Accept: "application/json" } });
        return r.ok && !r.redirected && r.json();
      };
      let s = await ask();
      while (s && talk && s.fresh && atEnd() && await more()) s = await ask();
      if (!s) return;
      counters((key) => s[key]);
      if (live && last) {
        live.hidden = !s.fresh;
        live.firstElementChild.textContent = s.fresh === 1 ? tr("Show 1 new post") : tr("Show {0} new posts", s.fresh);
      }
    } catch { /* offline: try again next time */ } finally { busy = false; }
  };
  if (talk) new IntersectionObserver(([e]) => { if (e.isIntersecting) check(); }).observe(talk.nextElementSibling);
  live?.firstElementChild.addEventListener("click", async (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    try {
      const r = await fetch(`/api/posts/${topic}?after=${last}`, { headers: { Accept: "application/json" } });
      if (!r.ok || r.redirected) throw new Error();
      const d = await r.json(), before = list.children.length;
      list.insertAdjacentHTML("beforeend", d.html); // rendered and escaped by the server
      last = d.last; live.hidden = true;
      const first = list.children[before];
      for (const el of [...list.children].slice(before)) el.classList.add("fresh");
      if (first) { first.tabIndex = -1; first.focus({ preventScroll: true }); first.scrollIntoView({ block: "start" }); }
      check();
    } catch { location.href = live.firstElementChild.href; }
  });

  // The connection is closed while nobody looks: browsers only allow a few per site.
  let source, timer, soon;
  const later = () => { clearTimeout(soon); soon = setTimeout(check, 150); };
  const listen = () => {
    if (document.hidden) { source?.close(); source = null; clearInterval(timer); timer = null; return; }
    if (!source && window.EventSource) {
      source = new EventSource("/api/live" + (topic ? `?topic=${topic}` : ""));
      source.addEventListener("posts", later);
      source.addEventListener("status", later);
    }
    timer ??= setInterval(check, 60_000); // in case a proxy holds the messages back
  };
  document.addEventListener("visibilitychange", () => { listen(); check(); });
  addEventListener("pagehide", () => { source?.close(); source = null; });
  addEventListener("pageshow", (e) => { if (e.persisted) { listen(); check(); } });
  listen();

  /* Remember where somebody stopped reading, for all devices */
  if (topic && list && !list.dataset.order) {
    let sent = 0, wait, moved = false;
    const report = () => {
      const posts = $$(".post", list).filter((p) => p.offsetParent);
      const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 40 || list.getBoundingClientRect().bottom < innerHeight;
      const at = end ? posts.at(-1) : posts.findLast((p) => p.getBoundingClientRect().top < innerHeight * 0.4) ?? posts[0];
      const id = Number(at?.id.slice(1));
      if (!moved || !id || id === sent) return;
      sent = id;
      navigator.sendBeacon("/api/position", new URLSearchParams({ post: id }));
    };
    addEventListener("scroll", () => { moved = true; clearTimeout(wait); wait = setTimeout(report, 1500); }, { passive: true });
    addEventListener("pagehide", report);
    document.addEventListener("visibilitychange", () => { if (document.hidden) report(); });
  }
}

/* The bell opens a small window with the latest notifications. On phones and without this script it leads to their page. */
const bell = document.querySelector('.me > a[href="/notifications"]');
if (bell) {
  const tray = Object.assign(document.createElement("div"), { className: "tray", id: "tray", tabIndex: -1, hidden: true });
  tray.setAttribute("role", "dialog"); tray.setAttribute("aria-label", tr("Notifications"));
  bell.setAttribute("aria-haspopup", "dialog"); bell.setAttribute("aria-expanded", "false"); bell.after(tray);
  const load = async () => {
    try {
      const r = await fetch("/api/inbox", { headers: { Accept: "application/json" } });
      if (!r.ok || r.redirected) throw new Error();
      const top = tray.querySelector(".inbox")?.scrollTop ?? 0;
      tray.innerHTML = (await r.json()).html; // rendered and escaped by the server
      const list = tray.querySelector(".inbox"); if (list) list.scrollTop = top;
    } catch { if (!tray.hidden) location.href = bell.href; }
  };
  const show = (open, back = false) => {
    if (open !== tray.hidden) return;
    tray.hidden = !open; bell.setAttribute("aria-expanded", String(open));
    if (open) {
      if (!tray.children.length) tray.innerHTML = `<div class="tray-wait">${"<i></i>".repeat(4)}</div>`;
      load(); tray.focus({ preventScroll: true });
    } else if (back) bell.focus();
  };
  bell.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || location.pathname === "/notifications") return;
    e.preventDefault(); show(tray.hidden);
  });
  document.addEventListener("click", (e) => { if (e.target.isConnected && !tray.contains(e.target) && !bell.contains(e.target)) show(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") show(false, true); });
  tray.addEventListener("focusout", (e) => { if (e.relatedTarget && !tray.contains(e.relatedTarget) && e.relatedTarget !== bell) show(false); });
  tray.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await fetch(e.target.action, { method: "POST", body: new URLSearchParams(new FormData(e.target)), headers: { Accept: "text/html" } });
      if (!r.ok) throw new Error();
      countersOf(new DOMParser().parseFromString(await r.text(), "text/html")); await load(); tray.focus({ preventScroll: true });
    } catch { toast(tr("That didn't work")); }
  });
  addEventListener("pagehide", () => show(false));
  // Something new arrived while the page is open
  document.addEventListener("notices", async () => {
    if (!calm.matches) bell.querySelector(".icon").animate({ rotate: ["0deg", "14deg", "-11deg", "7deg", "-4deg", "0deg"], transformOrigin: ["50% 10%", "50% 10%"] }, { duration: 700, easing: "ease-in-out" });
    if (!tray.hidden) return load();
    const inbox = document.querySelector("#inbox");
    if (!inbox || inbox.contains(document.activeElement) || inbox.querySelector(".sliding, [aria-busy=true]")) return;
    try {
      const r = await fetch(location.href), fresh = r.ok && new DOMParser().parseFromString(await r.text(), "text/html").querySelector("#inbox");
      if (fresh) { document.querySelector("#inbox").replaceWith(fresh); pushable(fresh); }
    } catch { /* the counter says it already */ }
  });
}

/* Installed as an app: a notice without a connection, and an entry in the menu where the browser offers it */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
addEventListener("beforeinstallprompt", (e) => {
  const menu = document.querySelector(".me .menu > div form");
  if (!menu || document.querySelector("[data-install]")) return;
  e.preventDefault();
  const b = Object.assign(document.createElement("button"), { className: "plain", type: "button", textContent: tr("Install as an app") });
  b.dataset.install = "";
  b.insertAdjacentHTML("afterbegin", '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3"/><path d="m7 10 5 5 5-5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/></svg>');
  b.addEventListener("click", async () => { await e.prompt(); b.remove(); });
  menu.before(b);
});

/* Messages from the browser, also when the forum is closed */
const push = document.querySelector("[data-push]");
if (push && "serviceWorker" in navigator && "PushManager" in window) {
  push.hidden = false;
  const say = (t) => { push.querySelector("[role=status]").textContent = t; };
  push.querySelector("button").addEventListener("click", async () => {
    try {
      if (await Notification.requestPermission() !== "granted") return say(tr("Your browser doesn't allow messages from this forum. You can change that in its settings."));
      await navigator.serviceWorker.register("/sw.js");
      const worker = await navigator.serviceWorker.ready;
      const key = Uint8Array.from(atob(push.dataset.push.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
      const old = await worker.pushManager.getSubscription();
      if (old) await old.unsubscribe();
      const { endpoint } = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const r = await fetch("/account/push", { method: "POST", body: new URLSearchParams({ endpoint }), headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error((await r.json()).error);
      location.reload();
    } catch (e) { say(e.message || tr("That didn't work. Try again later.")); }
  });
}

/* Passkeys */
if (window.PublicKeyCredential && navigator.credentials) {
  const from64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const to64 = (b) => btoa(Array.from(new Uint8Array(b), (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const ask = async (path, data) => {
    const r = await fetch(path, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams(data) }), j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return j;
  };
  const guarded = async (button, out, work) => {
    button.disabled = true; out.hidden = true;
    try { await work(); } catch (e) {
      out.textContent = e.name === "NotAllowedError" ? tr("Cancelled, or it took too long.") : e.name === "InvalidStateError" ? tr("This device already has a passkey for your account.") : e.message || tr("That didn't work. Try again.");
      out.hidden = false;
    }
    button.disabled = false;
  };
  const login = document.querySelector("[data-passkey]");
  if (login) {
    login.hidden = false;
    const button = login.querySelector("button");
    button.addEventListener("click", () => guarded(button, login.querySelector("[role=alert]"), async () => {
      const o = await ask("/login/passkey/start", {});
      const k = await navigator.credentials.get({ publicKey: { ...o, challenge: from64(o.challenge) } });
      const { to } = await ask("/login/passkey", { id: k.id, client: to64(k.response.clientDataJSON), auth: to64(k.response.authenticatorData), signature: to64(k.response.signature), next: button.dataset.next });
      location.href = to;
    }));
  }
  const add = document.querySelector("[data-passkey-add]");
  if (add) {
    add.hidden = false;
    const form = add.querySelector("form");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      guarded(form.querySelector("button"), form.querySelector("[role=alert]"), async () => {
        const o = await ask(form.action, new FormData(form));
        const k = await navigator.credentials.create({ publicKey: { ...o, challenge: from64(o.challenge), user: { ...o.user, id: from64(o.user.id) }, excludeCredentials: o.excludeCredentials.map((x) => ({ ...x, id: from64(x.id) })) } });
        const { to } = await ask("/account/passkeys", { name: form.elements.name.value, client: to64(k.response.clientDataJSON), attestation: to64(k.response.attestationObject) });
        location.href = to;
      });
    });
  }
}

/* The numbers at the top of the administration count up */
for (const el of $$("[data-roll]")) roll(el, "0");

/* Statistics: the number of the bar under the pointer or finger */
for (const chart of $$("[data-chart]")) {
  const out = chart.querySelector("[data-readout]"), usual = out.textContent;
  chart.addEventListener("pointerover", (e) => { out.textContent = e.target.closest("[data-tip]")?.dataset.tip ?? usual; });
  chart.addEventListener("pointerleave", () => { out.textContent = usual; });
}

/* An update of the forum: the page follows it, also while the server is gone for a moment */
if (document.querySelector("[data-updating]")) {
  const follow = () => setTimeout(async () => {
    try {
      const r = await fetch("/admin/system"), fresh = r.ok && new DOMParser().parseFromString(await r.text(), "text/html").querySelector("#update");
      if (fresh) {
        if (!fresh.querySelector("[data-updating]")) return location.reload();
        document.querySelector("#update").replaceWith(fresh);
      }
    } catch { /* not back yet */ }
    follow();
  }, 2000);
  follow();
}

/* Forgotten passwords: what is typed gets an answer at once, and the button tells how far things are */
for (const box of $$("[data-check]")) import("/static/signup.js").then((m) => m.start(box.closest("form"), box, tr)).catch(() => { /* the question is there */ });
for (const form of $$("[data-keycard]")) import("/static/password.js").then((m) => m.start(form, tr)).catch(() => { /* the form works without it */ });

/* A card with details at the names and pictures of members */
{
  const first = (e) => {
    if (!e.target.closest?.('a[href^="/member/"], [data-m]') || (e.type === "pointerover" ? e.pointerType !== "mouse" : !e.target.matches(":focus-visible"))) return;
    for (const type of ["pointerover", "focusin"]) document.removeEventListener(type, first);
    import("/static/card.js").then((m) => m.start(tr, e)).catch(() => { /* the link leads to the profile */ });
  };
  for (const type of ["pointerover", "focusin"]) document.addEventListener(type, first);
}

// Forums in the administration can be dragged to another place among their neighbours. The arrows do the same without a mouse.
// Both are saved in the background. If that fails, the forum goes back to where it was.
{
  const tree = document.querySelector(".tree:has(li[data-node])");
  const arm = () => { for (const li of $$("li[data-node]", tree)) liftable(li, (to, from) => save(li, { place: to }, from)); };
  const save = async (li, values, from, button) => {
    const id = li.dataset.node, list = li.parentElement, action = `/admin/forums/${id}/move`;
    tree.inert = true; tree.ariaBusy = "true";
    let page, answer;
    const seen = wait(button ? 230 : 0); // nothing is replaced while the rows still slide
    try {
      answer = await fetch(action, { method: "POST", body: new URLSearchParams(values), headers: { Accept: "text/html" } });
      page = new DOMParser().parseFromString(await answer.text(), "text/html");
    } catch { /* offline */ }
    await seen;
    const next = answer?.ok && page?.querySelector(".tree");
    if (page && !next && (answer.url.includes("/login") || page.querySelector('form[action="/admin/confirm"]'))) { // somebody has to log in or confirm first: the browser takes over
      const form = document.createElement("form");
      form.method = "post"; form.action = action;
      for (const [name, value] of Object.entries(values)) form.append(Object.assign(document.createElement("input"), { type: "hidden", name, value }));
      document.body.append(form); return form.submit();
    }
    tree.inert = false; tree.ariaBusy = "false";
    if (next) {
      tree.replaceChildren(...next.childNodes); arm();
      if (button) { const all = $$(`li[data-node="${id}"] > .node button[name="to"]`, tree); (all.find((b) => b.value === values.to) ?? all[0])?.focus({ preventScroll: true }); }
    } else {
      const rows = [...list.children];
      shift(rows, () => { li.remove(); list.insertBefore(li, list.children[from] ?? null); });
      button?.focus({ preventScroll: true }); toast(tr("That didn't work"));
    }
  };
  tree?.addEventListener("submit", (e) => {
    const li = e.target.closest("li[data-node]"), by = e.submitter, up = by?.value === "up", other = up ? li?.previousElementSibling : li?.nextElementSibling;
    if (by?.name !== "to" || !other || li.parentElement.classList.contains("sorting")) return;
    e.preventDefault();
    const from = [...li.parentElement.children].indexOf(li);
    shift([li, other], () => { if (up) other.before(li); else other.after(li); });
    save(li, { to: by.value }, from, by);
  });
  if (tree) arm();
}

/* The settings of a widget open beside the page. The form in there is the one of its own page and is sent like it. */
function drawer(page, back) {
  const from = page.querySelector(".admin-body"), form = from?.querySelector("form"), title = from?.querySelector("h2");
  if (!form || !title) return false;
  const box = document.createElement("dialog"), close = Object.assign(document.createElement("button"), { type: "button", className: "act", textContent: tr("Close"), onclick: () => box.close() }), top = document.createElement("header");
  box.className = "drawer admin-body"; title.id = "drawer-title"; box.setAttribute("aria-labelledby", title.id);
  from.querySelector("h1")?.remove(); from.querySelector(".up-link")?.remove(); for (const el of $$("[data-flash]", from)) el.remove();
  top.append(title, close); box.append(top, ...from.childNodes); document.body.append(box);
  box.addEventListener("click", (e) => { if (e.target === box) box.close(); });
  box.addEventListener("close", () => { box.remove(); back?.focus({ preventScroll: true }); });
  box.showModal(); box.querySelector("input:not([type=hidden]), select, textarea")?.focus({ preventScroll: true });
  return true;
}
const pageFrom = async (address, options) => { const r = await fetch(address, { headers: { Accept: "text/html" }, ...options }); return { r, page: new DOMParser().parseFromString(await r.text(), "text/html") }; };
document.addEventListener("click", async (e) => {
  const link = e.target.closest?.("a[data-drawer]");
  if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if (document.querySelector(".drawer") || link.ariaBusy === "true") return;
  link.ariaBusy = "true";
  try { const { r, page } = await pageFrom(link.href); if (!r.ok || !drawer(page, link)) location.href = link.href; } catch { location.href = link.href; }
  link.ariaBusy = "false";
});

/* Widgets are dragged within and between the places, and new ones out of the choice. A mouse takes the whole box, a finger the grip, so that the page can still be scrolled. */
if (document.querySelector(".board")) {
  const board = () => document.querySelector(".board"), query = () => `?page=${board().dataset.board}`;
  /** Boxes slide to where `change` puts them. */
  const glide = (boxes, change) => {
    const was = boxes.map((x) => x.getBoundingClientRect());
    for (const x of boxes) for (const a of x.getAnimations()) if (a.id === "glide") a.cancel();
    change();
    if (!calm.matches) boxes.forEach((x, i) => { const now = x.getBoundingClientRect(), dx = was[i].left - now.left, dy = was[i].top - now.top; if (now.width && was[i].width && (dx || dy)) x.animate({ translate: [`${dx}px ${dy}px`, "0 0"] }, { id: "glide", duration: 180, easing: EASE }); });
  };
  document.addEventListener("dragstart", (e) => { if (e.target.closest?.("[data-widget], [data-kind]")) e.preventDefault(); });
  document.addEventListener("pointerdown", (e) => {
    const li = e.target.closest?.("[data-widget], [data-kind]");
    if (!li || e.button || (e.pointerType !== "mouse" && !e.target.closest(".grip")) || e.target.closest("button") || board().ariaBusy === "true") return;
    const zones = $$("[data-zone]"), kind = li.dataset.kind, x0 = e.clientX, y0 = e.clientY, stop = new AbortController(), at = { signal: stop.signal };
    let x = x0, y = y0, ghost, gap, frame;
    const place = () => {
      ghost.style.translate = `${x - x0}px ${y - y0}px`;
      const far = (z) => { const r = z.parentElement.getBoundingClientRect(); return Math.hypot(Math.max(r.left - x, x - r.right, 0), Math.max(r.top - y, y - r.bottom, 0)); }, zone = zones.reduce((a, b) => far(b) < far(a) ? b : a);
      const others = $$("[data-widget]:not([hidden])", board()).filter((o) => o !== li);
      for (const z of zones) z.parentElement.classList.toggle("over", z === zone && far(zone) <= 40);
      // Outside of all places, a new one is put back
      if (kind && far(zone) > 40) { if (gap.isConnected) glide(others, () => gap.remove()); return; }
      const next = [...zone.children].find((o) => {
        if (o === li || o === gap) return false;
        const r = o.getBoundingClientRect(), before = document.dir === "rtl" ? x > r.left + r.width / 2 : x < r.left + r.width / 2;
        return zone.dataset.zone === "top" || zone.dataset.zone === "below" ? y < r.top || (y < r.bottom && before) : y < r.top + r.height / 2;
      }) ?? null;
      if (gap.parentElement !== zone || gap.nextElementSibling !== next) glide(others, () => zone.insertBefore(gap, next));
    };
    const edge = () => { const way = y < 80 ? -10 : y > innerHeight - 80 ? 10 : 0; if (way) { scrollBy({ top: way, behavior: "instant" }); place(); } frame = requestAnimationFrame(edge); };
    const start = () => {
      const box = li.getBoundingClientRect(); getSelection().removeAllRanges();
      gap = Object.assign(document.createElement("li"), { className: "gap" }); gap.style.height = `${kind ? 48 : box.height}px`;
      ghost = document.createElement("ul"); ghost.className = `ghost panel ${kind ? "kinds" : "zone"}`; ghost.append(li.cloneNode(true));
      Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` }); document.body.append(ghost);
      if (!kind) { li.before(gap); li.hidden = true; }
      document.documentElement.classList.add("dragging"); frame = requestAnimationFrame(edge);
    };
    const end = async (keep) => {
      stop.abort();
      if (!ghost) return;
      cancelAnimationFrame(frame); ghost.remove(); document.documentElement.classList.remove("dragging"); for (const z of zones) z.parentElement.classList.remove("over");
      const no = (c) => { c.preventDefault(); c.stopPropagation(); }; // letting go is not a click
      addEventListener("click", no, true); setTimeout(() => removeEventListener("click", no, true));
      const zone = gap.parentElement, to = zone ? [...zone.children].filter((o) => o !== li).indexOf(gap) : -1, was = `${li.parentElement.dataset.zone} ${[...li.parentElement.children].filter((o) => o !== gap).indexOf(li)}`;
      if (!keep || !zone || (!kind && was === `${zone.dataset.zone} ${to}`)) { gap.remove(); li.hidden = false; return; }
      const values = { zone: zone.dataset.zone, place: to, ...(kind && { type: kind }) }, action = kind ? `/admin/widgets/drop${query()}` : `/admin/widgets/${li.dataset.widget}/move${query()}`;
      if (!kind) { gap.replaceWith(li); li.hidden = false; }
      board().ariaBusy = "true";
      try {
        const { r, page } = await pageFrom(action, { method: "POST", body: new URLSearchParams(values) });
        // What is shown is what was really saved. A new one asks for its settings right away
        const list = kind && r.ok ? (await pageFrom(`/admin/widgets${query()}`)).page : page, fresh = list.querySelector(".board");
        if (!r.ok || !fresh) throw new Error();
        const said = kind && page.querySelector("[data-flash]"); if (said) toast(said.textContent, said.dataset.flash === "done");
        const id = kind && new URL(r.url).pathname.split("/").pop(); board().replaceWith(fresh);
        if (id) drawer(page, fresh.querySelector(`[data-widget="${id}"] a`));
      } catch { location.reload(); }
    };
    addEventListener("pointermove", (m) => { if (m.pointerId !== e.pointerId) return; x = m.clientX; y = m.clientY; if (!ghost) { if (Math.hypot(x - x0, y - y0) < 5) return; start(); } place(); }, at);
    addEventListener("pointerup", (m) => m.pointerId === e.pointerId && end(true), at); addEventListener("pointercancel", () => end(false), at);
    addEventListener("keydown", (k) => { if (k.key === "Escape") end(false); }, at);
  });
}

/* Rows that can be deleted are pushed aside with a finger: the action behind them grows with the gap. A long push does it at once. The button in the row does the same. */
function pushable(part) { for (const li of $$("li:has(> [data-away])", part)) {
  const form = li.querySelector("[data-away]"), under = Object.assign(document.createElement("button"), { type: "button", className: "behind", tabIndex: -1 }), label = document.createElement("span");
  under.setAttribute("aria-hidden", "true"); label.textContent = form.querySelector("button").title; under.append(label);
  li.classList.add("slide"); li.parentElement.classList.add("slides"); li.append(under);
  let x = 0;
  const put = (to, jump) => { x = to; li.classList.toggle("sliding", !!jump); li.style.translate = to ? `${to}px 0` : ""; under.style.width = `${-to}px`; under.classList.toggle("far", -to > li.offsetWidth * 0.5); };
  const go = () => { put(-li.offsetWidth); form.requestSubmit(form.querySelector("button")); };
  under.addEventListener("click", go);
  li.addEventListener("back", () => put(0));
  document.addEventListener("pointerdown", (e) => { if (x && !under.contains(e.target)) put(0); });
  li.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || under.contains(e.target) || form.ariaBusy === "true") return;
    const x0 = e.clientX, y0 = e.clientY, base = x, stop = new AbortController(), at = { signal: stop.signal };
    let on = false;
    li.addEventListener("pointermove", (m) => {
      const dx = m.clientX - x0;
      if (!on) { if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(m.clientY - y0)) return; on = true; li.setPointerCapture(m.pointerId); }
      put(Math.min(0, base + dx), true);
    }, at);
    li.addEventListener("pointerup", () => {
      stop.abort();
      if (!on) return;
      const no = (c) => { c.preventDefault(); c.stopPropagation(); };
      addEventListener("click", no, true); setTimeout(() => removeEventListener("click", no, true));
      if (-x > li.offsetWidth * 0.5) go(); else put(-x > 48 ? -104 : 0);
    }, at);
    li.addEventListener("pointercancel", () => { stop.abort(); put(0); }, at);
  });
} }
pushable(document);

/* The faces of those who take part lie on top of each other and spread out under the mouse. On touch screens they stay side by side. */
if (matchMedia("(hover: hover)").matches) for (const box of $$(".faces")) {
  const place = () => { let top, i = 0; for (const a of box.children) { if (a.offsetTop !== top) { top = a.offsetTop; i = 0; } a.style.setProperty("--i", i++); } };
  box.classList.add("fan"); new ResizeObserver(place).observe(box); place();
}

/* Light and dark: the new look spreads like ink from the button that was pressed */
document.querySelector(".looks")?.addEventListener("submit", async (e) => {
  const form = e.target, by = e.submitter, root = document.documentElement;
  if (!by || form.dataset.plain) return;
  e.preventDefault();
  const body = new URLSearchParams({ look: by.value }), saved = fetch(form.action, { method: "POST", body, redirect: "manual" }).then((r) => r.type === "opaqueredirect" || r.ok, () => false);
  const change = () => { root.dataset.theme = by.value; for (const b of $$("button", form)) b.setAttribute("aria-pressed", String(b === by)); };
  const dark = () => getComputedStyle(root).colorScheme === "dark" || (getComputedStyle(root).colorScheme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  const was = dark(), will = by.value === "dark" || (by.value === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  if (was === will || calm.matches || !document.startViewTransition) change();
  else {
    const r = by.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) * 1.2, seed = Math.random() * 7;
    // The edge runs unevenly, and becomes round before it leaves the screen
    const blot = (size, rough) => `polygon(${Array.from({ length: 180 }, (_, i) => { const a = (i / 180) * 2 * Math.PI, d = size * (1 + rough * (Math.sin(2 * a + seed) * 0.4 + Math.sin(5 * a - seed) * 0.4 + Math.sin(9 * a + 2 * seed) * 0.2)); return `${(x + Math.cos(a) * d).toFixed(1)}px ${(y + Math.sin(a) * d).toFixed(1)}px`; }).join()})`;
    root.classList.add("ink");
    const wipe = document.startViewTransition(change);
    wipe.finished.finally(() => root.classList.remove("ink"));
    wipe.ready.then(() => root.animate({ clipPath: [blot(0, 0), blot(far * 0.35, 0.16), blot(far, 0.08)] }, { duration: 650, easing: "cubic-bezier(.4, 0, .3, 1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
  }
  if (!await saved) { form.dataset.plain = "1"; form.requestSubmit(by); }
});

/* The heading of the banner on the first page is deciphered once per visit. Its real letters hold the place, so that no line jumps. */
{
  const h = document.querySelector(".intro h2"), seen = () => { try { const x = sessionStorage.getItem("read"); sessionStorage.setItem("read", h.textContent); return x === h.textContent; } catch { return true; } };
  if (h && !h.children.length && !calm.matches && !seen()) {
    const text = h.textContent, WIDE = "ABDGHKNRUXabcdeghknopsuvxz023456789#&=+?", THIN = "ijlrtf1!/:;|", view = document.createElement("span"), read = Object.assign(document.createElement("span"), { className: "sr", textContent: text });
    const cells = [...text].map((ch) => { const s = document.createElement("span"); s.textContent = ch; view.append(s); return s; }).filter((s) => s.textContent.trim());
    view.setAttribute("aria-hidden", "true"); view.className = "decode"; h.replaceChildren(read, view);
    const length = Math.min(1100, 400 + cells.length * 22), start = performance.now(), ends = cells.map((_, i) => (i / cells.length) * (length - 250) + Math.random() * 250);
    let last = 0;
    const step = (now) => {
      const t = now - start;
      if (t > length) { h.textContent = text; return; }
      if (now - last > 30) { last = now; cells.forEach((s, i) => { if (t < ends[i]) { const signs = /[a-zA-Z]/.test(s.textContent) && !/[ijlrtfI]/.test(s.textContent) ? WIDE : THIN; s.dataset.c = signs[Math.floor(Math.random() * signs.length)]; } else delete s.dataset.c; }); }
      requestAnimationFrame(step);
    };
    step(start);
  }
}

/* Lists with a position: arrows instead of numbers. The numbers stay in the form and are written anew. */
for (const table of $$("table.inputs")) {
  const rows = () => $$("tbody tr", table).filter((r) => r.querySelector('input[name^="at-"]')), count = () => rows().forEach((r, i, all) => {
    r.querySelector('input[name^="at-"]').value = i + 1;
    const [up, down] = $$("[data-move]", r); up.disabled = i === 0; down.disabled = i === all.length - 1;
  });
  if (rows().length < 2) continue;
  for (const row of rows()) {
    const input = row.querySelector('input[name^="at-"]'), box = document.createElement("span");
    input.type = "hidden"; box.className = "moves";
    for (const [step, sign, label] of [[-1, "↑", tr("Move up")], [1, "↓", tr("Move down")]]) {
      const b = Object.assign(document.createElement("button"), { type: "button", textContent: sign, title: label, className: "act" });
      b.dataset.move = step; b.setAttribute("aria-label", `${label}: ${input.getAttribute("aria-label") ?? ""}`);
      b.addEventListener("click", () => {
        const all = rows(), other = all[all.indexOf(row) + step];
        if (!other) return;
        shift([row, other], () => { step < 0 ? other.before(row) : other.after(row); });
        count(); (b.disabled ? box.querySelector("button:not(:disabled)") : b).focus();
        table.dispatchEvent(new Event("input", { bubbles: true }));
      });
      box.append(b);
    }
    input.after(box);
  }
  count();
}

/* Long forms say that something isn't saved yet */
for (const bar of $$(".savebar")) bar.closest("form").addEventListener("input", () => { bar.querySelector("[data-unsaved]").hidden = false; });

/* Permissions: nothing chosen gets lost, changes can be seen and undone, and saving leads back to the same line */
for (const form of $$("form[data-guard]")) {
  const lines = $$(".perm", form), hint = form.querySelector("[data-unsaved]"), key = "perms", mod = lines.find((l) => l.dataset.right === "moderate");
  const differs = (el) => el.tagName === "SELECT" ? el.selectedIndex !== Math.max(0, [...el.options].findIndex((o) => o.defaultSelected)) : (el.type === "radio" || el.type === "checkbox") && el.checked !== el.defaultChecked;
  const undo = Object.assign(document.createElement("button"), { type: "button", className: "btn quiet", textContent: tr("Undo changes"), hidden: true });
  hint?.before(undo);
  /** The parts of moderating follow the line above them, also before it is saved. */
  const follow = () => {
    if (!mod) return;
    const falls = Number(mod.dataset.falls), own = mod.querySelector("input:checked")?.value ?? "", v = falls < 0 || own === "" ? falls : Number(own);
    for (const l of lines) if (l.dataset.follows !== undefined) {
      l.classList.toggle("stuck", v < 0);
      for (const s of $$(".says", l)) { s.textContent = v > 0 ? tr("Yes") : v < 0 ? tr("Never") : tr("No"); s.className = `says ${v > 0 ? "yes" : v < 0 ? "never" : "no"}`; }
    }
  };
  let open = false;
  const look = () => {
    for (const l of lines) l.classList.toggle("changed", $$("input, select", l).some(differs));
    open = $$("input, select", form).some(differs);
    if (hint) hint.hidden = !open;
    undo.hidden = !open; follow();
  };
  undo.addEventListener("click", () => { form.reset(); look(); form.querySelector(".savebar .btn").focus({ preventScroll: true }); });
  form.addEventListener("input", look);
  form.addEventListener("submit", (e) => { if (!e.defaultPrevented) { open = false; sessionStorage.setItem(`${key}-at`, `${Math.round(scrollY)} ${Date.now()}`); } });
  addEventListener("beforeunload", (e) => { if (open) e.preventDefault(); });

  // Parts that were opened stay open in the next forum, too
  const parts = $$(".perms-part[data-part]", form), kept = () => (sessionStorage.getItem(`${key}-open`) ?? "").split(" ").filter(Boolean);
  for (const p of parts) {
    if (kept().includes(p.dataset.part)) p.open = true;
    p.querySelector("summary").addEventListener("click", () => sessionStorage.setItem(`${key}-open`, [...kept().filter((x) => x !== p.dataset.part), ...(p.open ? [] : [p.dataset.part])].join(" ")));
  }
  look();

  const box = document.querySelector(".perm-find"), find = box?.querySelector("input");
  if (find) {
    box.hidden = false;
    let before;
    find.addEventListener("input", () => {
      const q = find.value.trim().toLowerCase();
      before ??= parts.map((p) => p.open);
      for (const l of lines) l.hidden = !!q && !l.querySelector(".perm-name").textContent.toLowerCase().includes(q);
      parts.forEach((p, i) => { const some = $$(".perm", p).some((l) => !l.hidden); p.hidden = !!q && !some; p.open = q ? some : before[i]; });
      for (const s of $$(".perm-sub", form)) s.hidden = !!q;
      box.querySelector("[role=status]").hidden = !q || lines.some((l) => !l.hidden);
      if (!q) before = undefined;
    });
  }
  const [y, when] = (sessionStorage.getItem(`${key}-at`) ?? "").split(" ").map(Number);
  sessionStorage.removeItem(`${key}-at`);
  if (Date.now() - when < 15000) scrollTo({ top: y, behavior: "instant" });
}

/* Names of members are suggested while typing */
for (const input of $$("input[data-member]")) {
  const list = Object.assign(document.createElement("datalist"), { id: `${input.id}-names` });
  let timer, turn = 0;
  input.after(list); input.setAttribute("list", list.id);
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim(), now = ++turn;
    if (!q || [...list.children].some((o) => o.value === q)) return;
    timer = setTimeout(async () => {
      const r = await fetch(`/api/members?q=${encodeURIComponent(q)}`, { headers: { Accept: "application/json" } }).catch(() => null), found = r?.ok ? await r.json() : [];
      if (now === turn) list.replaceChildren(...found.map((u) => Object.assign(document.createElement("option"), { value: u.name })));
    }, 180);
  });
}

/* A link into a part that is folded up opens it */
const unfold = () => { let name = ""; try { name = decodeURIComponent(location.hash.slice(1)); } catch { /* not an address of ours */ } const at = name && document.getElementById(name), part = at && at.closest("details.folds:not([open])"); if (part) { part.open = true; at.scrollIntoView({ block: "center" }); } };
unfold(); addEventListener("hashchange", unfold);

/* Main menu: entries are dragged among their neighbours, and what stands below them comes along */
const entriesOf = document.querySelector("form[data-menu]");
if (entriesOf) for (const li of $$(".menu-list li", entriesOf)) liftable(li, () => {
  $$('[name^="at-"]', entriesOf).forEach((x, i) => { x.value = i + 1; });
  for (const list of $$(".menu-list, .menu-list ol", entriesOf)) [...list.children].forEach((x, i, all) => { const [up, down] = x.querySelectorAll('button[name="do"]'); up.disabled = !i; down.disabled = i === all.length - 1; });
  entriesOf.dispatchEvent(new Event("input", { bubbles: true }));
});

/* Rows of tabs that don't fit: the current one is in sight */
for (const now of $$('.tabs [aria-current], .sub [aria-current], .who [aria-current]')) { const row = now.parentElement.scrollWidth > now.parentElement.clientWidth ? now.parentElement : now.closest(".sub"); if (row && document.dir === "rtl") row.scrollLeft += Math.min(0, now.getBoundingClientRect().left - row.getBoundingClientRect().left - 24); else if (row) row.scrollLeft += now.getBoundingClientRect().right - row.getBoundingClientRect().right + 24 > 0 ? now.getBoundingClientRect().right - row.getBoundingClientRect().right + 24 : 0; }

/* Badges: the emblem follows the choices */
const emblemNow = document.querySelector("[data-emblem]");
if (emblemNow) {
  const form = emblemNow.closest("form"), chosen = (name) => form.querySelector(`[name=${name}]:checked`);
  form.addEventListener("change", () => {
    const plate = chosen("shape").parentElement.querySelector("svg"), sign = chosen("icon").parentElement.querySelector("svg"), all = plate.cloneNode(true);
    all.setAttribute("class", `emblem ec-${chosen("color").value}`);
    if (sign) {
      const [x, y] = plate.dataset.at.split(" "), copy = sign.cloneNode(true);
      copy.setAttribute("class", sign.classList.contains("solid") ? "solid" : "line");
      for (const [k, v] of Object.entries({ x, y, width: 24, height: 24 })) copy.setAttribute(k, v);
      all.append(copy);
    }
    emblemNow.replaceChildren(all);
  });
}
