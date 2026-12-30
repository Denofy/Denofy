import { isIPv6 } from "node:net";
import { useMail } from "./config.ts";
import { db, type Row } from "./db.ts";

export const ACCENTS: Record<string, string> = { green: "Green", blue: "Ink blue", red: "Wine red", slate: "Slate", violet: "Violet", orange: "Burnt orange" };
const defaults = {
  name: "Denofy",
  tagline: "A forum for everything that should outlast a chat.",
  /** A folder in themes/ or an uploaded theme, see themes.ts. */
  theme: "modern",
  /** Members may choose one of the installed themes for themselves. */
  themeChoice: "0",
  /** Empty = as the theme has it, one of ACCENTS, or "own" for the two colours below. */
  accent: "",
  colorBar: "#174a38",
  colorAccent: "#17634a",
  /** See FONTS and CORNERS in style.ts. */
  font: "",
  fontHeads: "",
  corners: "",
  /** Empty = as the theme has it, plain or color. */
  header: "",
  /** How wide pages get: empty = normal, "wide", or "full" for the whole window. */
  width: "",
  /** Where the menu is: "top", "side", or empty for the theme's choice. */
  menu: "",
  /** Where the author of a post stands: "flow" = above the text, "column" = beside it, with picture and rank, or empty for the theme's choice. */
  posts: "",
  css: "",
  /** Text below the heading on the first page, on top of the picture if there is one. */
  bannerText: "",
  /** The latest topic of this forum is shown on the first page. 0 = none. */
  newsForum: "0",
  /** The widgets as JSON, see widgets.ts. Empty = nobody has changed them yet, then homeSide counts. */
  widgets: "",
  /** What stood beside the forums before there were widgets. */
  homeSide: "latest,events,community,team,online",
  /** Most members who were here at the same time, and when. */
  onlineMost: "0",
  onlineMostAt: "0",
  /** An own page as the first page of the site, by number. 0 = the forums. */
  frontPage: "0",
  /** More entries for the menu, one per line: Label | https://… | symbol */
  menuLinks: "",
  /** The main menu as it was put together, see menu.ts. Empty = the usual one, with menuLinks at the end. */
  mainMenu: "",
  /** Footer: a few words about the forum, more links (as in the menu), and profiles elsewhere, one address per line. */
  footerText: "",
  footerLinks: "",
  socialLinks: "",
  /** The bot, see bot.ts: is it on, and which account is it. */
  bot: "0",
  botId: "0",
  /** Welcome: "" = never, now = right after signing up, post = after the first post. Empty texts = the usual ones. */
  botWelcome: "",
  botWelcomeText: "",
  botWelcomeSince: "0",
  botTour: "1",
  /** Days after which members who haven't written get a reminder. 0 = never. */
  botReminder: "0",
  botReminderText: "",
  botReminderSince: "0",
  botLevel: "0",
  botLevelText: "",
  /** Hours after which the bot replies in topics nobody has answered. 0 = never. */
  botUnanswered: "0",
  botUnansweredText: "",
  botUnansweredSince: "0",
  registration: "1",
  /** Visitors can write a reply first and sign up afterwards. */
  guestWriting: "1",
  /** Tell every browser once that the forum only uses necessary cookies. */
  cookieNotice: "1",
  /** Statistics and ads by others, see services.ts: which are on, whether visitors are asked about those without cookies, and what each needs. */
  services: "",
  servicesAsk: "1",
  gaId: "",
  matomoUrl: "",
  matomoSite: "",
  plausibleUrl: "",
  umamiUrl: "",
  umamiSite: "",
  cloudflareToken: "",
  adsId: "",
  adsLabel: "",
  adsenseId: "",
  adsenseSlot: "",
  adsensePlace: "bottom",
  /** What new members hear about from the start, see notices.ts: kinds that are off, as here:… mail:… push:… */
  noticesOff: "push:decision",
  /** How many approved posts a member needs before new ones appear right away. 0 = off. */
  approval: "0",
  /** Members must confirm their address before posting. Only applies when email is set up. */
  confirmEmail: "1",
  /** Team members only get their rights with two-factor login. */
  staff2fa: "0",
  /** Links are reviewed until a member has this many posts. 0 = off. */
  holdLinks: "3",
  /** Asked at sign-up when set. Several answers are separated by commas. */
  signupQuestion: "",
  /** Time of the newest backup that was copied to another place, see backup.ts. */
  copiedAt: "0",
  /** calc, recaptcha or turnstile, see signup-check.ts. */
  signupCheck: "",
  recaptchaKey: "",
  recaptchaSecret: "",
  turnstileKey: "",
  turnstileSecret: "",
  signupAnswer: "",
  /** Members who agreed to these pages before this time have to agree again. 0 = nobody. */
  termsSince: "0",
  rulesSince: "0",
  privacySince: "0",
  /** Members may connect programs that nobody has added, see programs.ts. */
  programs: "0",
  /** Let search engines list public topics. */
  indexing: "1",
  /** Ask programs that collect text for AI training to stay away, and refuse the known ones. */
  blockAi: "1",
  /** More programs to refuse, by part of their name, one per line. */
  blockedAgents: "",
  /** Days until removed topics and posts are deleted for good. 0 = never. */
  binDays: "0",
  /** Years new members confirm to have, 0 = nobody is asked. */
  minAge: "0",
  /** Days without a visit until an account is deleted, and days for confirming an address, see unused.ts. 0 = never. */
  unusedDays: "0",
  unconfirmedDays: "0",
  /** Days until entries of the log are deleted. 0 = never. */
  logDays: "0",
  /** Minutes members can change or delete their own posts. 0 = always. */
  editMinutes: "0",
  /** Members can have a signature below their posts. */
  signatures: "1",
  /** Members gain XP and levels, see levels.ts, and how much for what. */
  levels: "1",
  xpPost: "10",
  xpTopic: "10",
  xpReaction: "5",
  xpSolution: "50",
  /** Besides images. */
  fileTypes: "pdf, txt, csv, zip, docx, xlsx, odt, ods, mp4, webm",
  linkPreviews: "1",
  /** "1" = new pictures are only accepted with a description. For operators whom the law obliges, for example public bodies. */
  describePictures: "0",
  /** New private messages appear in the open conversation. */
  liveMessages: "1",
  /** Members can agree to news by email, see mailings.ts. */
  news: "0",
  /** Pictures from other sites through this server, see pictures.ts. Space for the copies in MB. */
  outsidePictures: "0",
  pictureCache: "500",
  pictureSecret: "",
  mailingRate: "600",
  /** The reactions as JSON, see forum.ts. Empty = the usual ones. */
  reactions: "",
  /** Hide a post after this many reports from regular members. 0 = off. */
  hideReports: "3",
  /** Ask a spam database at sign-up: 0 = no, hold = review the posts of hits, refuse. */
  spamDb: "0",
  /** Who besides the team may invite others: staff (nobody), regular, members. */
  invites: "staff",
  /** Who sees the calendar: 0 = nobody, it is off; members, all. And who besides the team adds events: staff (nobody), regular, members. */
  calendar: "0",
  calendarAdd: "regular",
  /** The clock the calendar goes by. */
  timeZone: "UTC",
  /** Shown to new members on the first page, with a link to the forum for introductions. */
  welcomeText: "Good to have you here. Have a look around, and don't be shy: nobody was born an expert.",
  introForum: "0",
  /** First steps after the setup: open while they are offered. Forums from before never had it. */
  guide: "",
  /** Members may change their name themselves, days between two changes, and how many days the old name stays on the profile. */
  nameChange: "0",
  nameWait: "90",
  nameShow: "365",
  /** Created when needed. */
  pushKey: "",
  /** Signs logins for other sites. Created when needed. */
  oidcKey: "",
  /** Ask once a day whether there is a new version: "" = nobody has decided yet, then nothing is asked. */
  updateCheck: "",
  /** The catalogue of plugins and themes, see catalogue.ts. catalogueCheck: "1" = look once a day. catalogueTold: versions the administrators heard of. */
  catalogueCheck: "",
  catalogue: "",
  catalogueAt: "0",
  catalogueError: "",
  catalogueTold: "",
  /** Comments below articles of other websites, see articles.ts. Sites: one origin per line. */
  articleSites: "",
  articleForum: "0",
  articleUser: "0",
  /** While somebody looks for a broken extension, see find-extension.ts. */
  extensionSearch: "",
  /** The newest version found (JSON, see updates.ts), when it was looked for, and why that failed. */
  updateFound: "",
  updateAt: "0",
  updateError: "",
  /** Administrators have been told about this version. */
  updateTold: "",
  /** The mail server from the administration. Without a host, SMTP_URL and MAIL_FROM count. smtpTls: "start" = STARTTLS, "full" = encrypted from the start. */
  smtpHost: "",
  smtpPort: "",
  smtpTls: "start",
  smtpUser: "",
  smtpSecret: "",
  mailFrom: "",
  /** The secret address where the mail provider reports what came back, see returned.ts, and when it last did. */
  returnedKey: "",
  returnedAt: "0",
  /** How emails look, see letter.ts. mailFormat: "" = with design, "text" = only text. mailColors: "" = those of the forum, "own" = the two below. */
  mailFormat: "",
  mailColors: "",
  mailBar: "#174a38",
  mailButton: "#17634a",
  /** Empty = as on the forum, plain, color or none. */
  mailHeader: "",
  mailLogo: "1",
  mailCorners: "",
  /** Below every email, for example who runs the forum. */
  mailFooter: "",
  maintenance: "0",
  maintenanceText: "",
  extensions: "[]",
  /** For guests whose browser asks for nothing we have, for feeds, and for members who haven't chosen. */
  language: "en",
};
/** What the forms call them, for the log. The others go by their name. */
export const LABELS: Partial<Record<keyof typeof defaults, string>> = {
  name: "Forum name", tagline: "Heading", bannerText: "Text below", newsForum: "Show the latest news from this forum", language: "Language", cookieNotice: "Notice about cookies",
  registration: "Registration", minAge: "Minimum age", invites: "Who can invite others", welcomeText: "Greeting for new members", guestWriting: "Visitors can write a reply before they sign up", introForum: "Forum for introductions", confirmEmail: "Members must confirm their email address before posting",
  nameChange: "Members can change their name themselves", nameWait: "Time between two changes of a name", nameShow: "Show an earlier name on the profile",
  approval: "Approve new members' posts", holdLinks: "Links from new members", hideReports: "Hide a post until a moderator decides", spamDb: "Ask stopforumspam.com at sign-up", staff2fa: "Two-factor login for the team",
  signupQuestion: "Question at sign-up", signupAnswer: "Accepted answers", signupCheck: "Check at sign-up", recaptchaKey: "reCAPTCHA: website key", recaptchaSecret: "reCAPTCHA: secret key", turnstileKey: "Turnstile: website key", turnstileSecret: "Turnstile: secret key",
  editMinutes: "Members can change and delete their own posts", signatures: "Signatures below posts", fileTypes: "Files members can upload, besides images", linkPreviews: "Show title and summary of linked pages", describePictures: "Descriptions of pictures, for people who can't see them", liveMessages: "New private messages in an open conversation",
  unusedDays: "Delete accounts nobody uses", unconfirmedDays: "Delete accounts whose email address was never confirmed", logDays: "Delete entries of the log", binDays: "Delete removed topics and posts for good",
  indexing: "Search engines", blockAi: "Programs that collect text for AI training", blockedAgents: "Refuse more programs",
  footerText: "A few words about the forum", footerLinks: "More links in the footer", socialLinks: "Your profiles elsewhere", themeChoice: "Choice for members", noticesOff: "Notifications",
  accent: "Colours", colorBar: "Your colour for the header", colorAccent: "Your colour for links and buttons", font: "Font", fontHeads: "Font for headings", menu: "Menu", posts: "Author of a post", header: "Header", corners: "Corners", width: "Width of the pages",
  calendar: "Who sees the calendar", calendarAdd: "Who can add events", timeZone: "Time zone", levels: "Show levels and XP", xpPost: "A post", xpTopic: "A new topic, on top of its first post", xpReaction: "A reaction from somebody else", xpSolution: "A reply that solves the topic of somebody else",
  articleSites: "Websites that may show them", articleForum: "Forum for the topics", articleUser: "Topics are written by", outsidePictures: "Show pictures from other sites through this server", pictureCache: "Space for the copies", news: "Offer news by email", mailingRate: "Emails per hour, at most",
  services: "Analytics and ads", gaId: "Measurement ID", matomoUrl: "Matomo: address", matomoSite: "Matomo: number of the website", plausibleUrl: "Plausible: address of the script", umamiUrl: "Umami: address of the script", umamiSite: "Umami: website ID", cloudflareToken: "Cloudflare: token",
  adsId: "Google Ads: tag ID", adsLabel: "Google Ads: conversion label for new accounts", adsenseId: "AdSense: publisher ID", adsenseSlot: "AdSense: number of the ad unit", adsensePlace: "Place of the ad unit",
  smtpHost: "Server name", smtpPort: "Port", smtpTls: "Encryption", smtpUser: "User name", smtpSecret: "Password", mailFrom: "Sender address",
  mailFormat: "Kind of email", mailColors: "Colours", mailBar: "Colour of the header", mailButton: "Colour of links and buttons", mailHeader: "Header", mailLogo: "Show the logo instead of the name", mailCorners: "Corners", mailFooter: "Text at the end of every email",
  bot: "The bot is on", botWelcome: "Send new members a private message", botTour: "Offer a short tour", botReminder: "Write to members who still haven't posted after this time", botLevel: "Congratulate members on a new trust level", botUnanswered: "Reply in topics nobody has answered after this time",
};
/** What a new forum starts with. Those from before keep what they had. */
export const NEW_FORUM = { guide: "open", outsidePictures: "1", logDays: "730", approval: "1", signupCheck: "calc" };
/** The language of a member, or of the forum if they haven't chosen one. */
export const languageOf = (u?: Row) => u?.language || settings().language;
export type Settings = typeof defaults;
/** The pages members agree to, see pages.ts. */
export const AGREED = ["terms", "rules", "privacy"] as const;
export type Agreed = (typeof AGREED)[number];
/** The last change of one of them that everybody has to agree to. */
export const agreeSince = () => { const s = settings(); return Math.max(...AGREED.map((p) => Number(s[`${p}Since`]))); };

export function settings(): Settings {
  return { ...defaults, ...db.once("settings", () => Object.fromEntries(db.all("SELECT key, value FROM settings").map((r) => [r.key, r.value]))) };
}
export function saveSettings(values: Partial<Settings> | Record<string, string>) {
  db.tx(() => {
    for (const [k, v] of Object.entries(values)) {
      db.run("INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", k, v!);
    }
  });
  if (Object.keys(values).some((k) => MAIL.test(k))) useMail(mailServer(settings()));
}

const MAIL = /^(smtp|mailFrom$)/;
/** The mail server from the administration, as an address like SMTP_URL. */
export function mailServer(s: Pick<Settings, "smtpHost" | "smtpPort" | "smtpTls" | "smtpUser" | "smtpSecret" | "mailFrom">): { url: string; from: string } | undefined {
  if (!s.smtpHost || !s.mailFrom) return;
  const full = s.smtpTls === "full", login = s.smtpUser ? `${encodeURIComponent(s.smtpUser)}:${encodeURIComponent(s.smtpSecret)}@` : "";
  const url = `${full ? "smtps" : "smtp"}://${login}${isIPv6(s.smtpHost) ? `[${s.smtpHost}]` : s.smtpHost}:${s.smtpPort || (full ? 465 : 587)}`;
  return URL.canParse(url) ? { url, from: s.mailFrom } : undefined;
}
useMail(mailServer(settings()));
