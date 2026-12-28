/**
 * Mail that comes back later. Many providers accept every email first and find out afterwards that nobody lives there, or that somebody
 * marked it as spam. They report that to an address of the forum, each in a form of its own. The secret in the address is the proof.
 */
import { refusedForGood } from "./mail.ts";
import { MAILS } from "./notices.ts";
import { db } from "./db.ts";
import { alert } from "./community.ts";
import { inLanguage, tr } from "./i18n.ts";
import { languageOf, saveSettings, settings } from "./settings.ts";

export interface Returned { kind: "gone" | "spam"; address: string; why: string }
type Any = Record<string, any>;
const text = (...all: unknown[]) => String(all.find((x) => typeof x === "string" && x) ?? "");
const obj = (x: unknown): Any => x && typeof x === "object" ? x as Any : {};
const listOf = (x: unknown): Any[] => (Array.isArray(x) ? x : []).slice(0, 1000).map(obj);

/** The providers write their words in different ways. */
const is = (x: unknown, ...words: string[]) => words.includes(String(x).toLowerCase());
/** One report, from whatever provider. Only what is final counts: a full mailbox or a server that is down passes. */
function one(x: Any): Returned[] {
  const as = (kind: Returned["kind"], address: unknown, ...why: unknown[]): Returned[] => typeof address === "string" && address.includes("@") ? [{ kind, address: address.replace(/^.*<|>.*$/g, "").trim().toLowerCase(), why: text(...why) }] : [];
  // Amazon SES, directly or inside a notification of SNS
  if (is(x.Type, "notification") && typeof x.Message === "string") { try { return one(obj(JSON.parse(x.Message))); } catch { return []; } }
  const amazon = x.notificationType ?? x.eventType;
  if (is(amazon, "bounce")) return is(obj(x.bounce).bounceType, "permanent") ? listOf(x.bounce.bouncedRecipients).flatMap((r) => as("gone", r.emailAddress, r.diagnosticCode)) : [];
  if (is(amazon, "complaint")) return listOf(obj(x.complaint).complainedRecipients).flatMap((r) => as("spam", r.emailAddress));
  // Postmark
  if (is(x.RecordType, "bounce")) return is(x.Type, "hardbounce", "bademailaddress") ? as("gone", x.Email, x.Description) : is(x.Type, "spamcomplaint") ? as("spam", x.Email) : [];
  if (is(x.RecordType, "spamcomplaint")) return as("spam", x.Email);
  // Mailgun
  const m = obj(x["event-data"]);
  if (m.event) return m.event === "failed" && m.severity === "permanent" ? as("gone", m.recipient, obj(m["delivery-status"]).message, obj(m["delivery-status"]).description) : m.event === "complained" ? as("spam", m.recipient) : [];
  // SendGrid, Mailjet, Brevo, and anything of one's own: {"event": "bounce", "email": "…", "reason": "…"}
  const event = text(x.event, x.type).toLowerCase(), why = [x.reason, x.error, x.description];
  if (["spam", "spamreport", "complaint", "complained"].includes(event)) return as("spam", x.email);
  if (["hard_bounce", "hardbounce", "invalid_email"].includes(event)) return as("gone", x.email, ...why);
  return event === "bounce" && x.hard_bounce !== false && !["blocked", "soft"].includes(x.event ? x.type : "") ? as("gone", x.email, ...why) : [];
}
export const read = (body: unknown): Returned[] => Array.isArray(body) ? listOf(body).flatMap(one) : one(obj(body));
/** Amazon wants to be asked back once. Only its own servers are. */
export function confirmAt(body: unknown): string {
  const x = obj(body), at = is(x.Type, "subscriptionconfirmation") ? String(x.SubscribeURL) : "";
  return URL.canParse(at) && new URL(at).protocol === "https:" && !new URL(at).port && /^sns\.[a-z\d-]+\.amazonaws\.com(\.cn)?$/.test(new URL(at).hostname) ? at : "";
}

/** Returns how many members it was about. */
export function take(list: Returned[], now = Date.now()): number {
  let n = 0;
  for (const r of list) {
    const u = db.get("SELECT * FROM users WHERE email = ? AND deleted_at IS NULL", r.address);
    if (r.kind === "gone") { refusedForGood(r.address, r.why, now); if (u) n++; continue; }
    if (!u) continue;
    n++;
    // Whoever calls it spam gets nothing more that wasn't asked for, and can turn it on again
    if (![...MAILS, "news_at"].some((k) => u[k])) continue;
    db.tx(() => {
      db.run(`UPDATE users SET ${MAILS.map((k) => `${k} = 0`).join(", ")}, news_at = NULL WHERE id = ?`, u.id);
      db.run("DELETE FROM mail_queue WHERE user_id = ? AND unsubscribe <> ''", u.id);
      inLanguage(languageOf(u), () => alert(u.id, () => tr("An email from us was marked as spam, so we turned off all emails about news. You can turn them on again here"), "/account/notifications", "mail"));
    });
  }
  saveSettings({ returnedAt: String(now) });
  return n;
}
export const isOn = () => settings().returnedKey.length > 20;
