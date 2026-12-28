/**
 * The bot of the forum: an account of its own that nobody can log in to. It follows fixed rules, writes texts the team has chosen,
 * and sends nothing to anybody else. Off at first.
 */
import { randomBytes } from "node:crypto";
import { Access } from "./access.ts";
import { FORUMS_ONLY } from "./areas.ts";
import { isBanned, nameKey } from "./auth.ts";
import { db, type Row } from "./db.ts";
import { addMessage, afterMessage, blockedBy, createReply, startConversation } from "./forum.ts";
import { on } from "./hooks.ts";
import { inLanguage, tr } from "./i18n.ts";
import { MAILS, wants, KINDS } from "./notices.ts";
import { languageOf, saveSettings, settings } from "./settings.ts";
import { LEVELS, trustOf } from "./trust.ts";
import { DAY, HOUR, MIN } from "./util.ts";

/* ---------- The account ---------- */

/** The account, also while the bot is off. */
export const account = (): Row | undefined => Number(settings().botId) ? db.get("SELECT * FROM users WHERE id = ? AND is_bot = 1 AND deleted_at IS NULL", Number(settings().botId)) : undefined;
/** The bot, if it is on and may write. */
export function bot(): Row | undefined {
  const b = settings().bot === "1" ? account() : undefined;
  return b && !isBanned(b) ? b : undefined;
}
/** Makes the account, or gives it another name. The name has to be checked before, see checkName. */
export function setAccount(name: string): number {
  return db.tx(() => {
    const old = account();
    if (old) { db.run("UPDATE users SET username = ?, username_key = ? WHERE id = ?", name, nameKey(name), old.id); return Number(old.id); }
    const now = Date.now(), quiet = KINDS.map((k) => k.key).join(" ");
    // No password fits, there is no address to write to, and nothing is ever kept or sent for it
    const { id } = db.run(`INSERT INTO users (username, username_key, email, pass_hash, group_id, created_at, last_seen_at, read_all_id, is_bot, email_verified_at, here_off, push_off, show_signatures, may_write) VALUES (?, ?, ?, ?, 2, ?, 0, 0, 1, ?, ?, ?, 0, 'nobody')`,
      name, nameKey(name), `bot-${randomBytes(8).toString("hex")}`, randomBytes(32).toString("hex"), now, now, quiet, quiet);
    db.run(`UPDATE users SET ${MAILS.map((m) => `${m} = 0`).join(", ")} WHERE id = ?`, id);
    saveSettings({ botId: String(id) });
    return id;
  });
}

/* ---------- What it says ---------- */

/** The usual texts. Where the team wrote none of its own, everybody gets them in their language. */
export const TEXTS = {
  botWelcomeText: () => tr("Hello {name}, welcome to {forum}! It's nice that you are here. If you have a question, just start a topic: others are glad to help."),
  botReminderText: () => tr("Hello {name}, you have been a member of {forum} for a while now. If you like, say hello in a topic or ask your first question. There are no silly ones."),
  botLevelText: () => tr("Congratulations, {name}! You have reached the level “{level}”. Thank you for taking part in {forum}."),
  botUnansweredText: () => tr("Hello {name}, nobody has answered yet. It often helps to add what you have already tried, or a picture. The topic is now in the list of unanswered topics, where others look for questions."),
} as const;
export type TextKey = keyof typeof TEXTS;
export const PLACES = ["name", "forum", "level"];
const said = (key: TextKey, u: Row, level = ""): string => {
  const all: Record<string, string> = { name: u.username, forum: settings().name, level };
  return (settings()[key].trim() || TEXTS[key]()).replace(/\{(name|forum|level)\}/g, (_, k) => all[k]);
};

/* ---------- Private messages ---------- */

/** Anything about a member that the bot has to remember. */
const about = (userId: number): Row => { db.run("INSERT OR IGNORE INTO bot_members (user_id) VALUES (?)", userId); return db.get("SELECT * FROM bot_members WHERE user_id = ?", userId)!; };
/** Members turn it off like every other kind of notification, or block it. */
const listens = (u: Row, b: Row) => !u.is_bot && !u.held && !u.deleted_at && !isBanned(u) && wants(u, "here", "bot") && !blockedBy(u.id).has(b.id);
/** Everything goes into one conversation, as long as the member is part of it. */
function tell(b: Row, u: Row, text: (u: Row) => string) {
  inLanguage(languageOf(u), () => {
    const x = about(u.id), there = x.conversation_id && db.get("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ?", x.conversation_id, u.id);
    if (there) addMessage(x.conversation_id, b.id, text(u));
    else db.run("UPDATE bot_members SET conversation_id = ? WHERE user_id = ?", startConversation(b.id, [u.id], tr`Messages from ${b.username}`, text(u)), u.id);
  });
}
/** The bot's conversation with this member. */
export const isTalk = (conversationId: number, userId: number): Row | undefined => bot() && db.get("SELECT * FROM bot_members WHERE conversation_id = ? AND user_id = ?", conversationId, userId);

function welcome(b: Row, u: Row) {
  if (u.held || about(u.id).welcomed) return; // whoever waits for the team is greeted once they are in
  db.run("UPDATE bot_members SET welcomed = 1 WHERE user_id = ?", u.id);
  if (listens(u, b)) tell(b, u, (x) => said("botWelcomeText", x) + (settings().botTour === "1" ? `\n\n${tr("If you want to try out how to write here, take the short tour: press “Start the tour” below or answer with the word tour.")}` : ""));
}

/* ---------- The tour ---------- */

/** What to do, and how the bot sees in the finished text that it worked. */
const STEPS: { task: (b: Row) => string; done: RegExp; well: () => string }[] = [
  { task: () => tr("**1 of 3: quoting.** Show which words you are answering. Put a > and a space at the beginning of a line, or use the button for quotes above the text. Quote me with any words you like."), done: /<blockquote/, well: () => tr("That's a quote. Everybody sees at once what you mean.") },
  { task: (b) => tr`**2 of 3: mentioning.** Write an @ directly before a name, and this member gets a notification. Try it with mine: @${b.username}`, done: /class="mention"/, well: () => tr("You called? That's how you get somebody's attention.") },
  { task: () => tr("**3 of 3: formatting.** Two asterisks around words make them **bold**, like this: `**important**`. The buttons above the text do the same. Send me something bold."), done: /<strong>/, well: () => tr("Very bold! One asterisk makes *italics*, and a - at the beginning of a line makes a list.") },
];
export function startTour(b: Row, u: Row) {
  about(u.id); db.run("UPDATE bot_members SET tour = 1 WHERE user_id = ?", u.id);
  tell(b, u, () => `${tr("Good, let's go. The tour has three small steps. Answer with the word stop to end it.")}\n\n${STEPS[0].task(b)}`);
}
/** Answers a message to the bot by fixed rules. */
function answer(conversationId: number, userId: number, body: string, html: string) {
  const b = bot(), x = b && userId !== b.id && isTalk(conversationId, userId), u = x && db.get("SELECT * FROM users WHERE id = ?", userId);
  if (!b || !x || !u) return;
  const word = body.trim().toLowerCase().replace(/[.!]$/, ""), step = STEPS[x.tour - 1], say = (text: () => string) => tell(b, u, text), to = (n: number) => db.run("UPDATE bot_members SET tour = ? WHERE user_id = ?", n, userId);
  if (step && word === "stop") { to(0); return say(() => tr("The tour is over. You can start it again whenever you like.")); }
  if (step && step.done.test(html)) {
    const next = STEPS[x.tour];
    to(next ? x.tour + 1 : 0);
    return say(() => `${step.well()}\n\n${next ? next.task(b) : tr("That was the whole tour. Now you know the most important things. Have fun here!")}`);
  }
  if (step) return say(() => `${tr("Not quite yet. Try it again:")}\n\n${step.task(b)}`);
  if (settings().botTour === "1" && word === "tour") return startTour(b, u);
  // Said once, not after every message
  if (!x.explained) { db.run("UPDATE bot_members SET explained = 1 WHERE user_id = ?", userId); say(() => tr("I'm a program and can't answer questions. Nobody from the team reads this conversation. Please ask in the forum, or write to a member of the team.")); }
}
afterMessage.push(answer);

/* ---------- Regular work ---------- */

on("user.registered", ({ userId }) => {
  const b = settings().botWelcome === "now" ? bot() : undefined, u = b && db.get("SELECT * FROM users WHERE id = ?", userId);
  if (b && u) welcome(b, u);
});

/** Nobody who was here before a message was turned on gets it all at once. */
const since = (key: string) => Number(settings()[key as "botWelcomeSince"]) || 0;
const PER_RUN = 50;
/** Once a minute. */
export function work(now = Date.now()) {
  const b = bot(), s = settings();
  if (!b) return;
  if (s.botWelcome) for (const u of db.all(`SELECT u.* FROM users u WHERE u.held = 0 AND ${s.botWelcome === "post" ? "u.post_count > 0 AND" : ""} u.created_at > ? AND u.deleted_at IS NULL AND u.is_bot = 0 AND NOT EXISTS (SELECT 1 FROM bot_members m WHERE m.user_id = u.id AND m.welcomed = 1) ORDER BY u.id LIMIT ${PER_RUN}`, since("botWelcomeSince"))) welcome(b, u);
  const days = Number(s.botReminder);
  if (days) for (const u of db.all(`SELECT u.* FROM users u WHERE u.post_count = 0 AND u.created_at > ? AND u.created_at < ? AND u.deleted_at IS NULL AND u.is_bot = 0 AND NOT EXISTS (SELECT 1 FROM bot_members m WHERE m.user_id = u.id AND m.reminded = 1) ORDER BY u.id LIMIT ${PER_RUN}`, since("botReminderSince"), now - days * DAY)) {
    about(u.id); db.run("UPDATE bot_members SET reminded = 1 WHERE user_id = ?", u.id);
    if (listens(u, b)) tell(b, u, (x) => said("botReminderText", x));
  }
  if (s.botLevel === "1") for (const u of db.all(`SELECT * FROM users WHERE last_seen_at > ? AND deleted_at IS NULL AND is_bot = 0 ORDER BY last_seen_at DESC LIMIT 200`, now - 5 * MIN)) {
    // The first look only remembers the level. Whoever loses one and gets it back hears nothing new
    const level = trustOf(u), x = about(u.id);
    if (x.level !== null && level <= x.level) continue;
    db.run("UPDATE bot_members SET level = ? WHERE user_id = ?", level, u.id);
    if (x.level !== null && listens(u, b)) tell(b, u, (y) => said("botLevelText", y, tr(LEVELS[level])));
  }
  const hours = Number(s.botUnanswered);
  if (!hours) return;
  const a = new Access(b);
  for (const t of db.all(`SELECT t.* FROM topics t JOIN nodes n ON n.id = t.forum_id WHERE t.created_at > ? AND t.created_at < ? AND t.reply_count = 0 AND t.bot_replies = 0 AND t.locked = 0 AND t.deleted_at IS NULL AND t.pending = 0 AND t.solution_id IS NULL AND n.private_topics = 0 AND ${FORUMS_ONLY}
    AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.topic_id = t.id AND p.user_id = ?) ORDER BY t.id LIMIT 20`, Math.max(since("botUnansweredSince"), now - hours * HOUR - 14 * DAY), now - hours * HOUR, b.id)) {
    const u = db.get("SELECT * FROM users WHERE id = ?", t.user_id)!, team = db.get("SELECT 1 FROM groups WHERE id = ? AND is_staff = 1", u.group_id);
    if (!team && a.can("reply", t.forum_id) && listens(u, b)) createReply(t, b.id, inLanguage(languageOf(u), () => said("botUnansweredText", u)));
  }
}
