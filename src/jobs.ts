/** Regular work in the background. */
import { copyDue, dailyBackup } from "./backup.ts";
import { cleanUp } from "./cases.ts";
import * as bin from "./bin.ts";
import * as drafts from "./drafts.ts";
import * as files from "./files.ts";
import { forgetConversations, renderAgain } from "./forum.ts";
import * as calendar from "./calendar.ts";
import * as reports from "./reports.ts";
import * as community from "./community.ts";
import { pushDue } from "./push.ts";
import { queueWeekly } from "./mails.ts";
import { runJobs } from "./hooks.ts";
import * as webhooks from "./webhooks.ts";
import * as stats from "./stats.ts";
import * as team from "./team.ts";
import * as bot from "./bot.ts";
import * as catalogue from "./catalogue.ts";
import * as links from "./links.ts";
import * as pictures from "./pictures.ts";
import * as incoming from "./incoming.ts";
import * as mailings from "./mailings.ts";
import * as stops from "./stops.ts";
import { lockDue } from "./topic-care.ts";
import * as updates from "./updates.ts";
import { expireErrors, logError } from "./errors.ts";
import { MIN } from "./util.ts";
import { countOnline } from "./who.ts";
import * as guestTexts from "./guest-texts.ts";
import * as unused from "./unused.ts";
import { eraseMessages } from "./privacy.ts";
import { prepareWords } from "./messages.ts";
import * as failedLogins from "./failed-logins.ts";

export function startJobs() {
  let counted = 0, greeted = 0;
  const round = async () => {
    try { cleanUp(); expireErrors(); drafts.cleanUp(); files.cleanUp(); links.cleanUp(); team.cleanUp(); webhooks.cleanUp(); community.cleanUp(); stops.cleanUp(); pictures.cleanUp(); bin.cleanUp(); guestTexts.cleanUp(); failedLogins.cleanUp(); reports.cleanUp(); eraseMessages(); forgetConversations(); } catch (e) { logError("Cleaning up", e); }
    try { await unused.cleanUp(); } catch (e) { logError("Accounts nobody uses", e); }
    try { community.promote(); community.awardBadges(); } catch (e) { logError("Groups and badges", e); }
    try { queueWeekly(); } catch (e) { logError("Weekly letter", e); }
    try { await updates.daily(); } catch (e) { logError("Looking for a new version", e); }
    try { await catalogue.daily(); } catch (e) { logError("Looking into the catalogue", e); }
    try { await dailyBackup(); } catch (e) { logError("Daily backup", e); }
    void copyDue().catch((e) => logError("Copy of the backup", e)); // can take hours the first time
  };
  const soon = async () => {
    try { if (Date.now() - counted > MIN) { counted = Date.now(); stats.flush(); countOnline(); } } catch (e) { logError("Statistics", e); }
    try { drafts.publishDue(); } catch (e) { logError("Scheduled topics", e); }
    try { lockDue(); } catch (e) { logError("Topics that lock themselves", e); }
    try { if (Date.now() - greeted > MIN) { greeted = Date.now(); bot.work(); } } catch (e) { logError("Bot", e); }
    try { community.remindDue(); calendar.remindDue(); } catch (e) { logError("Reminders", e); }
    try { mailings.sendDue(); } catch (e) { logError("Messages to members", e); }
    try { prepareWords(); } catch (e) { logError("Search in messages", e); }
    try { await pushDue(); } catch (e) { logError("Push messages", e); }
    void runJobs();
    try { await webhooks.deliver(); } catch (e) { logError("Webhooks", e); }
    void incoming.readDue().catch((e) => logError("Feeds", e));
    try { await links.fetchLinks(renderAgain); } catch (e) { logError("Link previews", e); }
  };
  setInterval(() => void soon(), 5000).unref();
  try { pictures.reconcile(); } catch (e) { logError("Pictures", e); }
  try { files.reconcile(); } catch (e) { logError("Files", e); }
  void round();
  setInterval(() => void round(), 10 * MIN).unref();
}
