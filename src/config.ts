import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_KEYS } from "./release-key.ts";
import { RELEASES_URL } from "./release.ts";

const env = process.env;
export const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

/** Uploads, pictures from other sites and backups go here, each in a folder of its own. */
const dataDir = env.DATA_DIR ?? (/[\\/]/.test(env.FORUM_DB ?? "") ? dirname(env.FORUM_DB!) : fileURLToPath(new URL("../data", import.meta.url)));
/** What somebody entered in the browser when the forum was set up, see installer.ts. Environment variables come first. */
export interface Chosen { databaseUrl: string; baseUrl: string; trustProxy: boolean }
export const chosenFile = join(dataDir, "server.json");
const chosen: Partial<Chosen> = existsSync(chosenFile) ? JSON.parse(readFileSync(chosenFile, "utf8")) : {};

export const config = {
  port: Number(env.PORT ?? 8000),
  /** Local only by default. Set this deliberately when running behind a proxy. */
  host: env.HOST ?? "127.0.0.1",
  /** postgres://user:password@host/database, or the same with mysql:// or mariadb://. */
  databaseUrl: env.DATABASE_URL || chosen.databaseUrl || "",
  /** The database was chosen in the browser. */
  byBrowser: !env.DATABASE_URL && !!chosen.databaseUrl,
  dataDir,
  /** A forum from the time of SQLite with its database in this file moves to the server at the first start, see import/sqlite.ts. */
  oldDb: env.FORUM_DB ?? "",
  publicDir: fileURLToPath(new URL("../public/", import.meta.url)),
  extensionsDir: env.FORUM_EXTENSIONS ?? fileURLToPath(new URL("../extensions/", import.meta.url)),
  /** Public address, e.g. https://forum.example.org. Enables secure cookies. */
  baseUrl: env.BASE_URL || chosen.baseUrl || "",
  /** smtp://user:password@host:587 (STARTTLS) or smtps://user:password@host:465 */
  smtpUrl: env.SMTP_URL ?? "",
  mailFrom: env.MAIL_FROM ?? "forum@localhost",
  /** For development: write mails to this folder as .eml files instead of sending them. */
  mailDir: env.MAIL_DIR ?? "",
  /** Only enable if your own proxy really sets X-Forwarded-For. */
  trustProxy: env.TRUST_PROXY ? env.TRUST_PROXY === "1" : !!chosen.trustProxy,
  /** Where daily backups go. "off" turns them off. */
  backupDir: env.BACKUP_DIR ?? "",
  /** Another place for encrypted copies of the backups and the uploaded files, see elsewhere.ts, and the password for them. */
  backupCopy: env.BACKUP_COPY ?? "",
  backupCopyKey: env.BACKUP_COPY_KEY ?? "",
  /** Uploaded files. */
  filesDir: env.FILES_DIR ?? "",
  /** Webhooks and login services may be on the operator's own network, e.g. a local Keycloak. */
  privateNetwork: env.PRIVATE_NETWORK === "1",
  /** Pages a visitor without an account may open per minute. 0 = no limit. */
  guestLimit: Number(env.GUEST_LIMIT ?? 120),
  /** Start without extensions, themes and own CSS, to repair a forum that no longer works. */
  safeMode: env.SAFE_MODE === "1",
  themesDir: env.FORUM_THEMES ?? fileURLToPath(new URL("../themes/", import.meta.url)),
  /** Your own extensions, themes and languages, in folders of these names. Unlike the ones above, an update never touches it. */
  ownDir: env.FORUM_OWN ?? fileURLToPath(new URL("../own", import.meta.url)),
  /** Set by install.sh: where the forum asks for an update and reads how it went, see server/update.ts. */
  updateDir: env.UPDATE_DIR ?? "",
  /** Where plugins and themes are shared, see catalogue.ts. "off" = nowhere. */
  catalogueUrl: (env.CATALOGUE_URL || "https://forum.denofy.com/plugins").replace(/\/+$/, ""),
  /** For those who make releases of their own, see https://docs.denofy.com/reference/releasing. */
  releasesUrl: (env.RELEASES_URL || RELEASES_URL).replace(/\/+$/, ""),
  releaseKeys: env.RELEASE_KEY ? [env.RELEASE_KEY] : RELEASE_KEYS,
  /** npm run dev: for people who write extensions and themes. */
  dev: process.argv.includes("--dev"),
  production: env.NODE_ENV === "production",
  postsPerPage: 20,
  topicsPerPage: 25,
  maxPostLength: 20_000,
  /** Base of all links in emails. Never taken from the request, where it could be forged. */
  siteUrl: "",
};
if (config.backupDir === "off") config.backupDir = "";
else config.backupDir ||= join(config.dataDir, "backups");
if (config.catalogueUrl === "off") config.catalogueUrl = "";
else if (!/^https?:$/.test(URL.canParse(config.catalogueUrl) ? new URL(config.catalogueUrl).protocol : "")) throw new Error("CATALOGUE_URL has to be an address that starts with https://.");
config.oldDb ||= join(config.dataDir, "forum.db");
config.filesDir ||= join(config.dataDir, "files");
const siteUrl = () => config.baseUrl.replace(/\/+$/, "") || `http://localhost:${config.port}`;
config.siteUrl = siteUrl();
/** Before anything else reads these settings. */
export function useChosen(x: Chosen) {
  Object.assign(config, x, { byBrowser: true });
  config.siteUrl = siteUrl();
}

if (config.smtpUrl) {
  if (!/^smtps?:$/.test(new URL(config.smtpUrl).protocol)) throw new Error("SMTP_URL must start with smtp:// or smtps://.");
  if (!config.baseUrl || !env.MAIL_FROM) throw new Error("SMTP_URL also needs BASE_URL (for links in emails) and MAIL_FROM (the sender address).");
}
if (!/^[^\s<>@]+@[^\s<>@]+$/.test(config.mailFrom)) throw new Error("MAIL_FROM must be a plain address such as forum@example.org.");

/** What the server was started with. The administration can have a mail server of its own, see mailServer in settings.ts. */
export const serverMail = { url: config.smtpUrl, from: config.mailFrom };
/** MAIL_DIR alone is for development. Then nothing is sent, not even with a copy of a real forum that has a mail server in its settings. */
export const mailToFolder = !!config.mailDir && !config.smtpUrl;
/** Without a mail server the forum works as before, just without email features. */
export let mailEnabled = !!(config.smtpUrl || config.mailDir);
export function useMail(own?: { url: string; from: string }) {
  const m = !mailToFolder && own || serverMail;
  config.smtpUrl = m.url; config.mailFrom = m.from;
  mailEnabled = !!(m.url || config.mailDir);
}
