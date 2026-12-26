// Convenience on top. Everything important works without this script.
const tr = (text, ...values) => (window.words?.[text] ?? text).replace(/\{(\d)\}/g, (_, i) => values[i]);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage blocked */ } },
};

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
function toast(text) {
  const el = document.createElement("button");
  el.type = "button"; el.textContent = text; el.title = tr("Close");
  const leave = () => { el.classList.add("gone"); setTimeout(() => el.remove(), 180); };
  let timer = setTimeout(leave, 3500 + text.length * 60);
  el.addEventListener("pointerenter", () => clearTimeout(timer));
  el.addEventListener("pointerleave", () => { timer = setTimeout(leave, 2000); });
  el.addEventListener("click", leave);
  toasts.append(el);
}
/* What the last page wanted to say. The empty place has to be there first, or screen readers miss it. */
for (const el of $$("[data-flash]")) { el.remove(); setTimeout(() => toast(el.textContent), 60); }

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

/* Small things happen on the spot: the form is sent, and only the part it belongs to is replaced. data-live says which part that is. */
document.addEventListener("submit", async (e) => {
  const form = e.target, by = e.submitter, part = form.dataset.live;
  if (!part || e.defaultPrevented) return;
  e.preventDefault();
  if (form.ariaBusy === "true") return;
  form.ariaBusy = "true";
  const body = new URLSearchParams(new FormData(form));
  if (by?.name) body.set(by.name, by.value);
  try {
    const r = await fetch(form.action, { method: "POST", body, headers: { Accept: "text/html" } }), page = new DOMParser().parseFromString(await r.text(), "text/html");
    const now = document.querySelector(part), next = page.querySelector(part);
    if (!r.ok) { toast(page.querySelector("main p")?.textContent || tr("That didn't work")); form.ariaBusy = "false"; return; }
    if (!now || (!next && form.dataset.gone === undefined)) { location.href = r.url; return; }
    const again = by?.value;
    if (!next) now.remove();
    else {
      for (const el of $$(part)) { const fresh = page.querySelector(part).cloneNode(true); el.replaceWith(fresh); if (el === now) ($$("button[value]", fresh).find((b) => b.value === again && !b.closest("details:not([open])")) ?? fresh.querySelector("summary, button"))?.focus({ preventScroll: true }); }
    }
    const said = page.querySelector("[data-flash]")?.textContent;
    if (said) toast(said);
  } catch { form.removeAttribute("data-live"); form.requestSubmit(by); } // offline or something odd: the browser takes over
});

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
  const add = async (list) => {
    let failed = "";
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
    status.textContent = failed || (richOf(area) ? tr("Added to your text. Click a picture to describe it for people who can't see it.") : tr("Added to your text. Put a description of the picture between the brackets, for people who can't see it."));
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
async function drafts(area, status) {
  const name = area.dataset.draft, key = draftKey(name), title = area.form.querySelector("#f-title");
  const read = () => { const v = store.get(key); try { const d = JSON.parse(v); if (d && typeof d === "object") return d; } catch { /* older format */ } return v ? { body: v, title: "", at: 0 } : null; };
  const write = (d) => store.set(key, d && (d.body || d.title) ? JSON.stringify(d) : "");
  const now = () => ({ body: area.value, title: title?.value ?? "", at: Date.now() });
  if (sessionStorage.getItem("sent") === key) { if (!document.querySelector(".note.bad")) store.set(key, ""); sessionStorage.removeItem("sent"); }
  let timer, later, touched = false, last = Promise.resolve();
  const send = (d) => last = last.then(async () => {
    try {
      const r = await fetch("/api/draft", { method: "POST", body: new URLSearchParams({ key: name, title: d.title, body: d.body }), headers: { Accept: "application/json" } });
      if (!r.ok) return;
      const { updated_at } = await r.json();
      const mine = read();
      if (mine && mine.at === d.at) write({ ...mine, at: updated_at, synced: true });
      if (updated_at) status.textContent = tr("Draft saved");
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
    clearTimeout(timer); clearTimeout(later); write(now()); sessionStorage.setItem("sent", key);
  });
  if (area.value || title?.value) return;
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
    const move = (way) => (e) => { const to = way < 0 ? li.previousElementSibling : li.nextElementSibling; if (!to) return; if (way < 0) to.before(li); else to.after(li); e.currentTarget.focus(); };
    row.append(button(tr("Move forward"), "↑", move(-1)), button(tr("Move back"), "↓", move(1)), button(tr("Take out"), "✕", () => { const next = li.nextElementSibling ?? li.previousElementSibling; li.remove(); (next?.querySelector("button") ?? drop?.querySelector("button"))?.focus(); }));
    li.querySelector(".check")?.remove(); li.append(row);
    li.draggable = true;
    li.addEventListener("dragstart", (e) => { if (e.target !== li) return; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); box.moving = li; li.classList.add("drag"); });
    li.addEventListener("dragend", () => { box.moving = undefined; li.classList.remove("drag"); });
    li.addEventListener("dragover", (e) => { const from = box.moving; if (!from || from === li) return; e.preventDefault(); if (from.compareDocumentPosition(li) & Node.DOCUMENT_POSITION_FOLLOWING) li.after(from); else li.before(from); });
    for (const input of li.querySelectorAll("input")) { input.addEventListener("focus", () => { li.draggable = false; }); input.addEventListener("blur", () => { li.draggable = true; }); } // text can be selected with the mouse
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
    if (pictures) { const note = Object.assign(document.createElement("input"), { name: `note-${f.key}`, maxLength: 200, placeholder: tr("Caption (optional)") }); note.setAttribute("aria-label", tr("Caption of {0}", f.name)); text.append(note); }
    list.append(li); arm(li);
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
  box.addEventListener("dragover", (e) => { if (!box.moving && e.dataTransfer.types.includes("Files")) { e.preventDefault(); box.classList.add("over"); } });
  for (const stop of ["dragleave", "drop"]) box.addEventListener(stop, () => box.classList.remove("over"));
  box.addEventListener("drop", (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });
  box.closest("form").addEventListener("submit", (e) => { if (busy) { e.preventDefault(); status.textContent = tr("Files are still being uploaded. One moment, please."); status.scrollIntoView({ block: "center" }); } });
}

/* One picture of an album: the arrow keys turn the page */
if (document.querySelector("[data-viewer]")) document.addEventListener("keydown", (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest("input, textarea, select")) return;
  const to = { ArrowLeft: "prev", ArrowRight: "next" }[e.key];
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
/* After "New topic" you land on a page without the same text box. */
if (document.body.dataset.topic || document.querySelector(".msg")) {
  const sent = sessionStorage.getItem("sent");
  if (sent === draftKey("new-topic") || sent === draftKey("new-message")) { store.set(sent, ""); sessionStorage.removeItem("sent"); }
}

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
function showShot(i) {
  shot = (i + shots.length) % shots.length;
  const a = shots[shot], small = a.querySelector("img"), [img, text, original] = large.querySelectorAll("img, p, a");
  img.src = a.href; img.alt = small.alt; text.textContent = small.alt; original.href = a.href;
  for (const b of large.querySelectorAll("[data-step]")) b.hidden = shots.length < 2;
}
function makeLarge() {
  large = Object.assign(document.createElement("dialog"), { className: "large" });
  large.setAttribute("aria-label", tr("Picture"));
  const button = (text, label, act) => { const b = Object.assign(document.createElement("button"), { type: "button", textContent: text, title: label, onclick: act }); b.setAttribute("aria-label", label); return b; };
  const back = button("‹", tr("Previous picture"), () => showShot(shot - 1)), next = button("›", tr("Next picture"), () => showShot(shot + 1));
  back.dataset.step = "-1"; next.dataset.step = "1";
  const foot = document.createElement("div");
  foot.append(document.createElement("p"), Object.assign(document.createElement("a"), { textContent: tr("Open original"), target: "_blank", rel: "noopener" }));
  large.append(document.createElement("img"), back, next, button("×", tr("Close"), () => large.close()), foot);
  large.addEventListener("click", (e) => { if (e.target === large) large.close(); });
  large.addEventListener("keydown", (e) => { const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (step && shots.length > 1) { e.preventDefault(); showShot(shot + step); } });
  let x = null;
  large.addEventListener("touchstart", (e) => { x = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  large.addEventListener("touchend", (e) => { const d = x === null ? 0 : e.changedTouches[0].clientX - x; if (Math.abs(d) > 60 && shots.length > 1) showShot(shot - Math.sign(d)); }, { passive: true });
  document.body.append(large);
}
document.addEventListener("click", (e) => {
  const a = e.target.closest?.(".prose a.pic");
  if (!a?.querySelector("img") || e.metaKey || e.ctrlKey || e.shiftKey || a.closest("[contenteditable]")) return;
  e.preventDefault();
  if (!large) makeLarge();
  shots = $$("a.pic", a.closest(".prose")).filter((x) => x.querySelector("img"));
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

/* New topic: similar topics, questions of the chosen forum, local time */
const topicForm = document.querySelector("[data-topic-form]");
if (topicForm) {
  const title = topicForm.querySelector("#f-title"), box = topicForm.querySelector(".similar");
  let timer, asked = "";
  const look = async () => {
    const q = title.value.trim();
    if (q === asked) return;
    asked = q;
    let list = [];
    if (q.length > 5) try { const r = await fetch(`/api/similar?q=${encodeURIComponent(q)}`, { headers: { Accept: "application/json" } }); if (r.ok) list = await r.json(); } catch { /* not important */ }
    if (asked !== q) return;
    box.hidden = !list.length;
    box.replaceChildren(...(list.length ? [Object.assign(document.createElement("p"), { textContent: tr("Maybe this was already discussed:") }), Object.assign(document.createElement("ul"), {})] : []));
    for (const t of list) {
      const a = Object.assign(document.createElement("a"), { href: t.href, target: "_blank", textContent: t.title });
      const li = document.createElement("li");
      li.append(a, ` ${t.solved ? "solved, " : ""}${t.replies} ${t.replies === 1 ? "reply" : "replies"}`);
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

/* Times for publishing: people think in their own time zone */
for (const at of $$("input[type=datetime-local][name=at]")) {
  const zone = (d) => { at.form.elements.tz.value = d.getTimezoneOffset(); };
  at.form.querySelector("label[for=f-at]").textContent = tr("Publish at (your local time)");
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
for (const box of $$("[data-asset]")) {
  const file = box.querySelector("input"), status = box.querySelector("[role=status]");
  file.addEventListener("change", async () => {
    let body = file.files[0];
    if (!body) return;
    try {
      status.textContent = tr("Uploading…");
      if (box.dataset.asset === "icon") {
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

/* Warning: a template fills in the form, but never replaces what somebody wrote */
const templates = document.querySelector("[data-templates]");
if (templates) {
  const form = templates.form, set = () => templates.selectedOptions[0]?.dataset ?? {};
  let before = set().text ?? "";
  form.querySelector("[name=fill]").hidden = true;
  templates.addEventListener("change", () => {
    const { text, points, days } = set(), { reason } = form.elements;
    if (!reason.value.trim() || reason.value === before) reason.value = text;
    form.elements.points.value = points; form.elements.days.value = days; form.elements.filled.value = templates.value;
    before = text;
  });
}

/* Links to copy: select everything at once */
document.addEventListener("focusin", (e) => { if (e.target.matches("input[readonly]")) e.target.select(); });

/* Header counters and new posts. The server says that something changed, then the page asks what. */
if ("user" in document.body.dataset) {
  const { topic } = document.body.dataset;
  let last = Number(document.body.dataset.last) || 0; // 0 = not on the last page
  const live = document.querySelector(".live"), list = document.querySelector("[data-posts]");
  const check = async () => {
    if (document.hidden) return;
    try {
      const r = await fetch("/api/status" + (topic && last ? `?topic=${topic}&after=${last}` : ""), { headers: { Accept: "application/json" } });
      if (!r.ok || r.redirected) return;
      const s = await r.json();
      for (const [key, name] of [["notices", "Notifications"], ["messages", "Messages"]]) {
        for (const el of $$(`[data-count=${key}]`)) {
          el.textContent = s[key]; el.hidden = !s[key];
          if (el.closest(".me")) el.parentElement.setAttribute("aria-label", `${name}, ${s[key]} unread`);
        }
      }
      if (live && last) {
        live.hidden = !s.fresh;
        live.firstElementChild.textContent = s.fresh === 1 ? tr("Show 1 new post") : tr("Show {0} new posts", s.fresh);
      }
    } catch { /* offline: try again next time */ }
  };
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

/* Installed as an app: a notice without a connection, and an entry in the menu where the browser offers it */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
addEventListener("beforeinstallprompt", (e) => {
  const menu = document.querySelector(".me .menu > div form");
  if (!menu || document.querySelector("[data-install]")) return;
  e.preventDefault();
  const b = Object.assign(document.createElement("button"), { className: "plain", type: "button", textContent: tr("Install as an app") });
  b.dataset.install = "";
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
for (const li of document.querySelectorAll(".tree li[data-node]")) {
  li.draggable = true;
  li.addEventListener("dragstart", (e) => { e.stopPropagation(); li.classList.add("drag"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", li.dataset.node); });
  li.addEventListener("dragend", () => { li.classList.remove("drag"); for (const x of document.querySelectorAll(".tree .over")) x.classList.remove("over"); });
  const moved = () => { const from = document.querySelector(".tree li.drag"); return from && from !== li && from.parentElement === li.parentElement ? from : null; };
  li.addEventListener("dragover", (e) => { if (!moved()) return; e.preventDefault(); e.stopPropagation(); li.classList.add("over"); });
  li.addEventListener("dragleave", () => li.classList.remove("over"));
  li.addEventListener("drop", (e) => {
    const from = moved(); if (!from) return;
    e.preventDefault(); e.stopPropagation();
    const form = document.createElement("form"), place = document.createElement("input");
    form.method = "post"; form.action = `/admin/forums/${from.dataset.node}/move`; place.type = "hidden"; place.name = "place"; place.value = [...li.parentElement.children].indexOf(li);
    form.append(place); document.body.append(form); form.submit();
  });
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
        step < 0 ? other.before(row) : other.after(row);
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

/* The links to the parts of a long page show where one is */
const jump = document.querySelector(".jump");
if (jump) {
  const links = $$("a", jump), parts = links.map((a) => document.getElementById(a.hash.slice(1)));
  const mark = () => {
    const at = innerHeight + scrollY >= document.documentElement.scrollHeight - 4 ? parts.length - 1 : Math.max(0, parts.findLastIndex((p) => p && p.getBoundingClientRect().top < 180));
    links.forEach((a, i) => { if (i === at) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current"); });
    // On phones the links are one row that can be pushed sideways
    if (jump.scrollWidth > jump.clientWidth && links[at]) jump.scrollLeft = links[at].offsetLeft - (jump.clientWidth - links[at].offsetWidth) / 2;
  };
  addEventListener("scroll", mark, { passive: true }); mark();
}

/* Rows of tabs that don't fit: the current one is in sight */
for (const now of $$('.tabs [aria-current], .sub [aria-current], .who [aria-current]')) { const row = now.parentElement.scrollWidth > now.parentElement.clientWidth ? now.parentElement : now.closest(".sub"); if (row) row.scrollLeft += now.getBoundingClientRect().right - row.getBoundingClientRect().right + 24 > 0 ? now.getBoundingClientRect().right - row.getBoundingClientRect().right + 24 : 0; }
