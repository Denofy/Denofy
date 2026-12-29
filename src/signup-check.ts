/**
 * Three ways to keep programs from signing up. A calculation the browser does by itself, without anybody else: new forums start with it.
 * Or reCAPTCHA by Google or Turnstile by Cloudflare with the operator's own keys: then the browser loads it, but only on the page for signing up.
 * The question of the settings is always the other way in, for everyone without JavaScript or who doesn't want to ask them.
 * The calculation also works without a question. Then everybody gets in, but without it, posts wait for a moderator.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { html, type Raw } from "./html.ts";
import { tr } from "./i18n.ts";
import { settings } from "./settings.ts";
import { MIN } from "./util.ts";

export type Check = "" | "calc" | "recaptcha" | "turnstile";
/** Without a question, Google and Cloudflare would lock out everyone without JavaScript, so they aren't asked then. */
export function checkNow(): Check {
  const s = settings();
  return s.signupCheck === "calc" ? "calc" : !s.signupQuestion ? "" : s.signupCheck === "recaptcha" && s.recaptchaKey && s.recaptchaSecret ? "recaptcha" : s.signupCheck === "turnstile" && s.turnstileKey && s.turnstileSecret ? "turnstile" : "";
}

/* ---------- The calculation ---------- */

/** Zeros at the beginning of the hash, in bits. Every one more doubles the work; this is about a second on a phone. */
export const BITS = 18;
const VALID = 60 * MIN, key = randomBytes(32), used = new Map<string, number>();
const sign = (text: string) => createHmac("sha256", key).update(text).digest("base64url").slice(0, 22);
export function task(now = Date.now()): string { const text = `${(now + VALID).toString(36)}.${randomBytes(9).toString("base64url")}`; return `${text}.${sign(text)}`; }
/** `answer` is the task, a colon and the number that was found. */
export function solved(answer: string, now = Date.now()): boolean {
  const [, until, text, mark] = /^([a-z\d]{1,12})\.([\w-]{12})\.([\w-]{22}):\d{1,12}$/.exec(answer) ?? [];
  if (!mark) return false;
  const good = Buffer.from(sign(`${until}.${text}`)), got = Buffer.from(mark);
  if (good.length !== got.length || !timingSafeEqual(good, got) || parseInt(until, 36) < now || used.has(text)) return false;
  return createHash("sha256").update(answer).digest().readUInt32BE(0) >>> (32 - BITS) === 0;
}
/** Every task counts for one account. Returns what gives it back. */
function take(answer: string, now = Date.now()): () => void {
  for (const [k, until] of used) if (until < now) used.delete(k);
  const [until, text] = answer.split(".");
  used.set(text, parseInt(until, 36));
  return () => { used.delete(text); };
}

/* ---------- reCAPTCHA and Turnstile ---------- */

export const GOOGLE = { url: "https://www.google.com/recaptcha/api/siteverify" }, CLOUDFLARE = { url: "https://challenges.cloudflare.com/turnstile/v0/siteverify" };
/** Only the answer of the visitor's browser goes there from this server, not the address of the connection. */
async function vouched(kind: Check, token: string): Promise<boolean> {
  if (!token || token.length > 5000) return false;
  try {
    const r = await fetch((kind === "turnstile" ? CLOUDFLARE : GOOGLE).url, { method: "POST", body: new URLSearchParams({ secret: kind === "turnstile" ? settings().turnstileSecret : settings().recaptchaSecret, response: token }), signal: AbortSignal.timeout(6000), headers: { "User-Agent": "Denofy" }, redirect: "error" });
    return r.ok && (await r.json() as { success?: unknown }).success === true;
  } catch { return false; } // the question is still there
}
/** What the page may load on top. Only for the one with the form. */
export const allowed = (csp: string): string => checkNow() === "turnstile" ? csp.replace("script-src 'self'", "script-src 'self' https://challenges.cloudflare.com").replace("frame-src 'self'", "frame-src 'self' https://challenges.cloudflare.com") : checkNow() !== "recaptcha" ? csp
  : csp.replace("script-src 'self'", "script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/").replace("frame-src 'self'", "frame-src 'self' https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/");

/* ---------- Both ---------- */

/** Goes around the question of the form. */
export function around(question: Raw | false): Raw | false {
  const kind = checkNow();
  return !kind ? question : html`<div data-check="${kind}" data-task="${kind === "calc" ? `${BITS}:${task()}` : kind === "turnstile" ? settings().turnstileKey : settings().recaptchaKey}"><div data-question>${question}</div>
    ${kind === "recaptcha" && html`<noscript><p class="hint">${tr("With JavaScript, you could tick a box by Google instead.")}</p></noscript>`}${kind === "turnstile" && html`<noscript><p class="hint">${tr("With JavaScript, Cloudflare could check your browser instead.")}</p></noscript>`}</div>`;
}
/** Whether this sign-up may go on. `undo` is for when the account can't be made after all. `unsure`: could be a program, so somebody should look at the posts. */
export async function passes(answer: string, proof: { calc: string; box: string }): Promise<{ ok: boolean; undo?: () => void; unsure?: boolean }> {
  const question = settings().signupQuestion, right = settings().signupAnswer.toLowerCase().split(",").map((a) => a.trim()), kind = checkNow();
  if (question ? right.includes(answer.toLowerCase()) : !kind) return { ok: true };
  if (kind === "calc" && solved(proof.calc)) return { ok: true, undo: take(proof.calc) };
  if (!question) return { ok: true, unsure: true };
  return { ok: (kind === "recaptcha" || kind === "turnstile") && await vouched(kind, proof.box) };
}
