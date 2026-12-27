/** Says which mail server a forum starts with. Run by mail-settings.test.ts in a process of its own. */
await import("../src/settings.ts");
const { config, mailEnabled } = await import("../src/config.ts"), { db } = await import("../src/db.ts");
console.log(config.smtpUrl, config.mailFrom, mailEnabled);
db.close();
