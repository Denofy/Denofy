// The card for logging in, signing up and forgotten passwords: rules that tick themselves off, and a button that tells how far things are.
import { isCommon } from "./common-passwords.js";

const LONG = 10;
const EYE = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/><path class="cut" d="M4 4l16 16" pathLength="1"/><path class="slash" d="M4 4l16 16" pathLength="1"/></svg>';
const TICK = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path class="yes" d="M20 6 9 17l-5-5" pathLength="1"/></svg>';

export function start(form, tr) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)"), pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const button = form.querySelector(".btn"), { again } = form.elements, first = form.elements.password ?? form.elements.current, fields = [...form.querySelectorAll(".key-field input")];
  const label = button.textContent, quick = "quick" in form.dataset, note = form.querySelector(".key-note");
  /** Words that are easy to guess here: the name of the forum, and what was entered above. */
  const own = () => [...(form.dataset.own ?? "").split("\n"), form.elements.username?.value.trim(), form.elements.email?.value.trim(), form.elements.email?.value.trim().split("@")[0]].filter(Boolean);
  let tried = false;
  form.noValidate = true; // the messages below say the same, where it belongs
  const status = document.createElement("p");
  status.className = "sr"; status.setAttribute("role", "status"); form.append(status);

  /* What is wrong unfolds below the field */
  const says = new Map(fields.map((el) => {
    const fold = document.createElement("div"), text = document.createElement("p");
    fold.className = "key-say"; text.id = `say-${el.id}`; fold.append(text); el.closest(".key-field").append(fold);
    el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), el === first && form.querySelector("#key-rules") && "key-rules", text.id].filter(Boolean).join(" "));
    return [el, { fold, text }];
  }));
  function say(el, message = "") {
    const { fold, text } = says.get(el);
    if (message) text.textContent = message; // the old one stays while it folds away
    text.toggleAttribute("hidden", !message && calm.matches);
    fold.classList.toggle("open", !!message);
    if (message) el.setAttribute("aria-invalid", "true"); else el.removeAttribute("aria-invalid");
  }
  const shake = (el) => { if (!calm.matches) el.animate({ translate: ["0", "-7px", "6px", "-4px", "2px", "0"] }, { duration: 380, easing: "ease-out" }); };

  /* The rules. One that is broken only turns red after a try to save, nobody likes to be corrected while typing. */
  const rules = Object.fromEntries([...form.querySelectorAll("[data-rule]")].map((li) => {
    const heard = document.createElement("span"); heard.className = "sr"; li.append(heard);
    return [li.dataset.rule, { li, heard }];
  }));
  function check() {
    const p = first?.value ?? "", met = Object.fromEntries(Object.keys(rules).map((key) => [key, key === "long" ? p.length >= LONG : key === "rare" ? !!p && !isCommon(p, own()) : !!p && p === again.value]));
    rules.long?.li.style.setProperty("--so-far", Math.min(1, p.length / LONG));
    for (const [key, { li, heard }] of Object.entries(rules)) {
      li.classList.toggle("ok", met[key]); li.classList.toggle("bad", tried && !met[key]);
      heard.textContent = met[key] ? tr("Done") : "";
    }
    const all = Object.values(met).every(Boolean);
    form.classList.toggle("ready", all && fields.every((el) => el.value));
    return all;
  }
  form.addEventListener("input", (e) => {
    if (says.has(e.target)) say(e.target);
    if (again && e.target === first && first.value === again.value) say(again);
    check();
  });
  again?.addEventListener("change", () => { if (again.value && again.value !== first.value) say(again, tr("The two passwords are not the same.")); });
  check(); // the browser may have filled something in

  /* One eye opens both fields */
  const eyes = [first, again].filter(Boolean).map((el) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "key-eye"; b.innerHTML = EYE;
    b.addEventListener("click", () => { look(first.type === "password"); });
    el.after(b);
    return b;
  });
  function look(open) {
    for (const el of [first, again]) if (el) { const { selectionStart: a, selectionEnd: z } = el; el.type = open ? "text" : "password"; if (el === document.activeElement) el.setSelectionRange(a, z); }
    for (const b of eyes) { b.classList.toggle("open", open); b.ariaLabel = b.title = open ? tr("Hide password") : tr("Show password"); }
  }
  look(false);

  /** The button changes what it shows: the old goes up, the new comes from below. */
  function face(text, picture = "") {
    const old = button.querySelector(".face:last-of-type"), now = document.createElement("span");
    now.className = "face"; now.innerHTML = picture; now.append(text);
    button.append(now);
    if (calm.matches) return old.remove();
    now.animate({ opacity: [0, 1], translate: ["0 14px", "0 0"], filter: ["blur(4px)", "blur(0)"] }, { duration: 320, easing: "cubic-bezier(.2, .8, .2, 1)" });
    old.animate({ opacity: [1, 0], translate: ["0 0", "0 -14px"], filter: ["blur(0)", "blur(4px)"] }, { duration: 220, easing: "ease-in", fill: "forwards" }).finished.then(() => old.remove(), () => old.remove());
  }

  /** The first field that isn't right, with the reason next to it. */
  function wrong() {
    let bad;
    tried = true; const all = check();
    for (const el of fields) {
      const text = el === first && !el.value ? again ? tr("Enter a new password.") : tr("Enter your password.")
        : el === again && !el.value ? tr("You forgot to repeat your password.") : el === again && el.value !== first.value ? tr("The two passwords are not the same.")
        : el.required && !el.value.trim() ? tr("Please fill this in.") : el.type === "email" && el.validity.typeMismatch ? tr("Please enter a valid email address.") : "";
      if (text) { say(el, text); bad ??= el; } else if (el === first && !all && (!rules.same || first.value.length < LONG || isCommon(first.value, own()))) bad ??= el;
    }
    for (const { li } of Object.values(rules)) if (li.classList.contains("bad")) shake(li);
    return bad;
  }

  form.addEventListener("submit", async (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    if (form.ariaBusy === "true") return;
    note.replaceChildren();
    const el = wrong();
    if (el) { shake(el.closest(".key-in")); el.focus(); return; }
    if (!form.reportValidity()) return; // boxes to agree to, and questions of the forum
    look(false);
    form.ariaBusy = "true"; face("", '<span class="spin"></span>'); status.textContent = tr("One moment, please.");
    await form.ready; // see signup.js
    let r, answer;
    try {
      [r] = await Promise.all([fetch(form.action, { method: "POST", body: new URLSearchParams(new FormData(form)), headers: { Accept: "text/html", "X-Card": "1" } }), pause(calm.matches ? 0 : quick ? 300 : 600)]);
      answer = r.ok && r.headers.get("content-type")?.startsWith("application/json") ? await r.json() : new DOMParser().parseFromString(await r.text(), "text/html");
    } catch { return form.submit(); } // offline or something odd: the browser takes over
    if (answer.to === "/login" && quick) { location.href = answer.to; return; } // the time for the code is over
    if (answer.to) { // it worked, and the next page says what comes now
      // With a second factor, logging in isn't over yet
      const done = answer.to.startsWith("/login/code") ? tr("One more step") : form.dataset.done;
      face(done, TICK); status.textContent = done; form.classList.add("saved");
      await pause(quick || calm.matches ? 700 : 1500);
      form.classList.add("leave");
      await pause(calm.matches ? 0 : 240);
      location.href = answer.to; return;
    }
    const next = r.ok && !answer.querySelector("[data-keycard]") && answer.querySelector("main");
    if (next) { document.querySelector("main").replaceWith(next); document.title = answer.title; next.querySelector(".btn")?.focus(); return; } // a page of its own, such as one that sends what was waiting
    form.ariaBusy = "false"; face(label); status.textContent = "";
    form.again?.(answer);
    const said = answer.querySelector(".key-note");
    if (said?.childElementCount) note.replaceChildren(...said.childNodes);
    else note.append(Object.assign(document.createElement("p"), { className: "note bad", role: "alert", textContent: answer.querySelector("main p")?.textContent || tr("That didn't work") }));
    shake(note); note.scrollIntoView({ block: "nearest" });
    if (quick) { const last = fields.at(-1); last.value = ""; check(); last.focus({ preventScroll: true }); }
  });
  // Whoever goes back finds a fresh card
  addEventListener("pageshow", (e) => { if (e.persisted && form.classList.contains("saved")) location.reload(); });
}
