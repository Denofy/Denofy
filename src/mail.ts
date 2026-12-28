/** Outgoing mail: message format, queue and delivery. What the mails say is in mails.ts. */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, mailEnabled } from "./config.ts";
import { db } from "./db.ts";
import { logError } from "./errors.ts";
import { inLanguage } from "./i18n.ts";
import { letterHtml, letterText } from "./letter.ts";
import { languageOf, settings } from "./settings.ts";
import { SmtpError, smtpSend } from "./smtp.ts";
import { HOUR, MIN } from "./util.ts";

/** Wait after each failed attempt. After the last one the message is dropped. */
const RETRY = [MIN, 5 * MIN, 30 * MIN, 2 * HOUR, 12 * HOUR];

/** Encodes header text unless it is plain ASCII. `special` characters would have a meaning in this header. */
const word = (s: string, special = /=\?/) => /^[\x20-\x7e]{0,200}$/.test(s) && !special.test(s) ? s
  : s.match(/[\s\S]{1,12}/gu)!.map((part) => `=?UTF-8?B?${Buffer.from(part).toString("base64")}?=`).join("\r\n ");

/** `asked`: the member is waiting for it, so it is tried even if the address refused email before. */
export interface Mail { to: string; subject: string; text: string; unsubscribe?: string; asked?: boolean }

/** After refusals on this many days in a row, an address only gets what its owner asks for. */
export const REFUSALS = 3;
/** Whether email may go to this member, as part of a query. */
export const reachable = (u: string) => `${u}.mail_refused < ${REFUSALS}`;
/** For every change of the address: the new one starts afresh. */
export const FRESH = "mail_refused = 0, mail_refused_at = NULL, mail_answer = ''";

const part = (type: string, text: string) => [`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: base64", "", Buffer.from(text).toString("base64").replace(/.{76}(?=.)/g, "$&\r\n")];
/** The text, and below it the same with a design. Mail programs show the last part they understand. */
function body(m: Mail): string[] {
  const text = part("text/plain", letterText(m.text));
  if (settings().mailFormat === "text") return text;
  const between = `=_${randomUUID()}`;
  return [`Content-Type: multipart/alternative;\r\n boundary="${between}"`, "", `--${between}`, ...text, `--${between}`, ...part("text/html", letterHtml(m.subject, m.text)), `--${between}--`, ""];
}

export function format(m: Mail, from = config.mailFrom): string {
  const clean = (s: string) => s.replace(/[\r\n]+/g, " ");
  return [
    `From: ${word(clean(settings().name), /[^\w -]/)} <${from}>`,
    `To: <${clean(m.to)}>`,
    `Subject: ${word(clean(m.subject))}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomUUID()}@${from.split("@")[1]}>`,
    "Auto-Submitted: auto-generated",
    ...(m.unsubscribe ? [`List-Unsubscribe: <${m.unsubscribe}>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click"] : []),
    "MIME-Version: 1.0",
    ...body(m),
  ].join("\r\n");
}

/** `via`: a mail server to try out, instead of the one in use. */
export async function deliver(m: Mail, via = { url: config.smtpUrl, from: config.mailFrom }): Promise<void> {
  const message = format(m, via.from);
  if (via.url) return smtpSend(new URL(via.url), via.from, m.to, message);
  if (!config.mailDir) throw new SmtpError("Email is not set up.", true);
  mkdirSync(config.mailDir, { recursive: true });
  writeFileSync(join(config.mailDir, `${Date.now()}-${randomUUID().slice(0, 8)}.eml`), message);
}

let started = false;
/** Queues a message; it survives restarts. Does nothing when email is not set up. */
export function enqueue(userId: number | null, m: Mail) {
  if (!mailEnabled) return;
  if (userId && !m.asked && db.get("SELECT 1 FROM users WHERE id = ? AND email = ? AND mail_refused >= ?", userId, m.to, REFUSALS)) return;
  db.run("INSERT INTO mail_queue (user_id, recipient, subject, body, unsubscribe, next_at) VALUES (?, ?, ?, ?, ?, ?)",
    userId, m.to, m.subject, m.text, m.unsubscribe ?? "", Date.now());
  if (started) setImmediate(() => void flush());
}

/** Remembers that the address of a member refused an email. Several within 20 hours count once: it can be a short fault. */
function refused(userId: number, address: string, answer: string, now: number) {
  db.run("UPDATE users SET mail_refused = mail_refused + 1, mail_refused_at = ?, mail_answer = ? WHERE id = ? AND email = ? AND (mail_refused_at IS NULL OR mail_refused_at <= ?)", now, answer, userId, address, now - 20 * HOUR);
  // What still waits would only be refused as well
  db.run("DELETE FROM mail_queue WHERE user_id = ? AND recipient = ? AND EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND u.email = ? AND u.mail_refused >= ?)", userId, address, userId, address, REFUSALS);
  // The new address of a change that waits for its confirmation. The page of the account says so
  db.run("UPDATE email_tokens SET refused = 1 WHERE user_id = ? AND email = ?", userId, address);
}

/** The provider says afterwards that nothing will ever arrive there, see returned.ts. Then one report is enough. */
export function refusedForGood(address: string, answer: string, now = Date.now()) {
  const why = answer.replace(/[^\s<>]+@[^\s<>]+/g, "(address)").slice(0, 500);
  db.run("UPDATE users SET mail_refused = ?, mail_refused_at = ?, mail_answer = ? WHERE email = ? AND deleted_at IS NULL", REFUSALS, now, why, address);
  db.run("DELETE FROM mail_queue WHERE recipient = ?", address);
  db.run("UPDATE email_tokens SET refused = 1 WHERE email = ?", address);
}

let busy = false;
export async function flush(now = () => Date.now()): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const q = db.get("SELECT * FROM mail_queue WHERE next_at <= ? ORDER BY id LIMIT 1", now());
      if (!q) return;
      const wait = RETRY[q.attempts];
      // Reschedule before sending, so a crash can't cause a rapid resend loop.
      db.run("UPDATE mail_queue SET attempts = attempts + 1, next_at = ? WHERE id = ?", now() + (wait ?? HOUR), q.id);
      try {
        const reader = q.user_id ? db.get("SELECT language FROM users WHERE id = ?", q.user_id) : undefined;
        await inLanguage(languageOf(reader), () => deliver({ to: q.recipient, subject: q.subject, text: q.body, unsubscribe: q.unsubscribe || undefined }));
        db.run("DELETE FROM mail_queue WHERE id = ?", q.id);
        if (q.user_id) db.run(`UPDATE users SET ${FRESH} WHERE id = ? AND email = ? AND mail_refused > 0`, q.user_id, q.recipient);
      } catch (e) {
        const drop = !wait || (e instanceof SmtpError && e.permanent);
        if (drop) db.run("DELETE FROM mail_queue WHERE id = ?", q.id);
        // The answer of a mail server can contain the address, which is no business of the error log.
        const answer = String(e instanceof Error ? e.message : e).replace(/[^\s<>]+@[^\s<>]+/g, "(address)");
        if (drop && q.user_id && e instanceof SmtpError && e.address) refused(q.user_id, q.recipient, answer.replace("Recipient: ", ""), now());
        // Our own fault. If it was the reminder of unused.ts, the member has to get another one before the account goes
        else if (drop && q.user_id) db.run("UPDATE users SET unused_mail_at = NULL WHERE id = ?", q.user_id);
        logError(`Email${drop ? ", gave up" : ", will retry"}`, answer);
      }
    }
  } finally { busy = false; }
}

export function startMailer(everyRound: () => void) {
  started = true;
  const round = () => {
    if (!mailEnabled) return; // can be set up in the administration at any time
    try { everyRound(); } catch (e) { logError("Mailer", e); }
    void flush().catch((e) => logError("Mailer", e));
  };
  round();
  setInterval(round, 30_000).unref();
}
