/** The card for logging in, signing up and forgotten passwords. Without JavaScript it is a plain form; public/password.js makes it answer while typing. */
import { html, raw, type Raw } from "../html.ts";
import { icon, symbol } from "../icons.ts";
import { problem } from "./layout.ts";

interface Card {
  sign: "key" | "mail" | "lock" | "invite" | "gear" | "shield"; action?: string; title: Raw; lead?: Raw; error?: string; /** Below the error, such as a link to the reason. */ more?: Raw | string | false;
  /** The fields in the box, and what the password has to be. */ fields?: Raw; rules?: Raw; /** Between the box and the button. */ rest?: unknown;
  button: Raw; /** What the button says when it worked. */ done: string; /** Words that are too easy to guess here. */ own?: string[]; /** Whoever does this every day doesn't wait for a long goodbye. */ quick?: boolean;
}
export const keyCard = (k: Card) => html`<form method="post"${k.action && html` action="${k.action}"`} class="panel form key-card" data-keycard="${k.sign}" data-done="${k.done}"${k.quick && raw(" data-quick")}${k.own && html` data-own="${k.own.join("\n")}"`}>
  <div class="key-top"><span class="key-sign" aria-hidden="true">${k.sign === "key" ? symbol("key") : icon(k.sign)}</span>${k.title}${k.lead}</div>
  <div class="key-note">${problem(k.error)}${k.more}</div>
  ${k.fields && html`<div class="key-box"><div class="key-fields">${k.fields}</div>${k.rules}</div>`}
  ${k.rest}<button class="btn"><span class="face">${k.button}</span></button></form>`;

/** The label lies in the empty field and moves up as soon as there is something in it. */
export const keyField = (f: { label: string; name: string; type?: string; value?: string; hint?: string; attrs: string }) => html`<div class="key-field"><div class="key-in"><label for="f-${f.name}">${f.label}</label>
  <input id="f-${f.name}" name="${f.name}" type="${f.type ?? "text"}" value="${f.value ?? ""}" placeholder=" " ${raw(f.attrs)}${f.hint && html` aria-describedby="h-f-${f.name}"`}></div>${f.hint && html`<small id="h-f-${f.name}">${f.hint}</small>`}</div>`;

const MARK = raw('<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="ring" cx="12" cy="12" r="9"/><circle class="so-far" cx="12" cy="12" r="9" pathLength="1"/><circle class="full" cx="12" cy="12" r="10"/><path class="yes" d="m7.8 12.4 2.9 2.9 5.7-6.1" pathLength="1"/><path class="no" d="M12 7.2v5.6M12 16.4v.1"/></svg>');
/** The same rules as in checkPassword(). `twice` is for pages that ask for the password two times. */
export const keyRules = (twice = false) => html`<div class="key-rules" id="key-rules"><p>Your password:</p><ul>
  <li data-rule="long">${MARK}<span>has at least 10 characters</span></li>
  <li data-rule="rare">${MARK}<span>is hard to guess, so not “Password123!” or your name</span></li>
  ${twice && html`<li data-rule="same">${MARK}<span>is the same in both fields</span></li>`}</ul></div>`;
