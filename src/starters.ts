/**
 * The texts that rules and legal pages start from, in the language of the forum. They follow the settings, so that the privacy policy
 * says what this forum really does: a line with {{x}} in front, or the part in {{x|…}}, is only there if x is the case.
 */
import { db } from "./db.ts";
import { checkNow } from "./signup-check.ts";
import { active, SERVICES, type ServiceId } from "./services.ts";
import { settings } from "./settings.ts";

const TEXTS: Record<string, Record<string, string>> = {
  en: {
    terms: `## Who offers this forum

[[Name and address of the person or organisation running this forum]]

## Your account

Taking part is free. {{age|You have to be at least {{minAge}} years old.}}{{noage|[[Minimum age, if there is one.]]}} Everyone has one account and keeps the password to themselves. You can delete your account in the settings at any time, without giving a reason.

## What you write

Your texts and pictures stay yours. You allow us to store them and show them on this forum for as long as they are here. Only publish what you have the rights to.

The [rules](/rules) say how we treat each other here, and what happens if somebody breaks them.

## What we promise, and what we don't

We run this forum with care, but we can't promise that it is always available. We can end the forum or close an account for a good reason and say so beforehand where possible. [[Liability: have this part checked, because the law of your country sets limits.]]

## Changes

If these terms change in an important way, we ask you to agree to them again before you go on writing.
`,
    rules: `## In short

Be kind, stay on topic, and help others the way you would like to be helped.

## What is not allowed

- Insults, threats, discrimination and harassment
- Illegal content, or links to it
- Advertising without permission from the team
- Publishing private information about other people
- Texts and pictures you don't have the rights to

## How we moderate

People moderate this forum. New members' first posts or links may be held back until a moderator has looked at them. If something breaks these rules, we can remove it, warn the author, or ban the account for a while or permanently. Warnings carry points that expire. A certain number of points leads to a ban automatically.

We always tell you what we decided and why. You can object once within six months, even if you are banned.

If you see something that breaks the rules, use "Report" below the post. For illegal content there is [a form that works without an account](/report).

## Changes

If these rules change in an important way, we ask you to agree to them again.
`,
    privacy: `## Who is responsible

[[Name, address and email of the person or organisation running this forum]]

## What we store when you use this forum

- **Your account:** name, email address, a password that can't be read back (hash), and what you add to your profile yourself, such as a picture, your location or a signature
{{age}}- **Your age:** only that you confirmed to be old enough, no date of birth
- **What you write:** posts and their earlier versions, private messages, reactions, votes, reports and objections
- **Drafts and files:** unfinished texts, for up to 90 days, and files you upload. We remove the place, time and camera from photos. Files you don't use anywhere are deleted after a week
{{calendar}}- **Calendar:** your events, answers and reminders
- **Notes by the team** about members, for example about earlier problems
- **What you set up:** followed and muted things, bookmarks, groups, badges, where you stopped reading, and who invited you
- **Messages from the browser,** if you turn them on: an address at the message service of your browser (for example Google, Mozilla, Apple or Microsoft). We send no content there, only that something is new
- **Keys and connections,** if you set them up: passkeys (only the public part), keys for the programming interface, your number at another service you log in with, and which sites you log in to with your account here. Those sites get only what you agreed to
- **Logins:** when you logged in and the type of browser and system, for example "Firefox on Windows", so that you can recognise your devices
- **Failed logins to your account,** with time and browser
- **Decisions about your account or posts,** with the reasons, and a log of what the team did

The database does not contain the IP addresses of visitors. The server only keeps them in memory for a short time to stop attacks and overload.
{{ip}}
{{ip}}Exception: we block single addresses or ranges from which the forum was attacked or misused. They are in a list that only administrators see.

[[Your web server or hosting provider may keep its own logs with IP addresses. Describe what is logged and for how long.]]

## Why, and on what legal basis

We need this data to run the forum for you (Art. 6(1)(b) GDPR) and to keep it safe and lawful (Art. 6(1)(c) and (f) GDPR). News by email and messages from the browser need your consent (Art. 6(1)(a) GDPR), which you can withdraw at any time. [[Check whether this fits your case.]]

## Cookies

We only use cookies the forum needs: \`sid\` keeps you logged in, \`dev\` recognises your browser so that we can warn you about unknown logins, \`mfa\`, \`trip\` and \`visitor\` are used for some minutes while you log in, \`lang\`, \`look\`, \`folded\`, \`closed\` and \`cookies\` remember the language you chose, light or dark, the parts of the first page you folded up, the announcements you closed and that you have read the notice about cookies, \`text\` keeps a reply you wrote before signing up for a day, and \`flash\` shows short messages. {{quiet|There is no tracking and no advertising.}}{{consent|With your consent, {{consent}} are added. They may set further cookies, for example \`_ga\`, \`_gcl_au\` or \`__gads\`. You can withdraw your consent at any time with “Cookie settings” at the bottom of every page.}}

## Who else gets data

[[Hosting provider and email provider, with address. Is there a data processing agreement?]]

{{counted}}For statistics about visits, your browser loads {{counted}}. That service gets your IP address, information about your browser and which public pages you open. [[Address of the provider, legal basis, how long the data is kept]]
{{counted}}
{{advertised}}For advertising, your browser loads {{advertised}} from Google. Google gets your IP address, information about your browser and which public pages you open. The ads are not personalised. [[Address of the provider, legal basis, how long the data is kept]]
{{advertised}}
{{turnstile}}On the page for signing up, your browser loads Turnstile by Cloudflare, which tells people from programs. For that, Cloudflare gets your IP address and information about your browser. If you don't want that, turn off JavaScript for this page and answer the question instead.
{{turnstile}}
{{captcha}}On the page for signing up, your browser loads reCAPTCHA by Google, which tells people from programs. For that, Google gets your IP address and information about your browser and what you do on that page. If you don't want that, turn off JavaScript for this page and answer the question instead.
{{captcha}}
{{spam}}When you sign up, we ask the database of stopforumspam.com whether your connection is known for spam. For that, your IP address and a hash of your email address are sent there.
{{spam}}
{{hooks}}We send new public posts and the names of new members to other services: [[which ones, for example Discord, and what for]]
{{hooks}}
{{login}}If you log in with an account of another service ({{services}}), that service learns that you log in here, and we get your number, name and email address there.
{{login}}
Public posts can be read by everyone and found by search engines. {{direct|If a post contains a picture from another website, your browser loads it from there, and that website sees your IP address.}}{{proxy|Pictures from other websites are loaded by our server, so those websites don't learn who reads here.}} Videos from YouTube or Vimeo only load after you click them. For links in public posts, our server fetches the title of the page; the website doesn't learn anything about you.

## How long we keep it

Your account stays until you delete it. You can do that yourself in the settings; your posts and private messages then remain without your name unless you choose to remove their text as well.{{unused| We delete accounts nobody has used for {{unusedDays}} days. You get an email 30 days before.}}{{unconfirmed| We delete accounts whose email address isn't confirmed after {{unconfirmedDays}} days if nothing was written with them.}} Messages from the contact form and reports without an account are deleted one year after we answered them. Technical error messages are deleted after 30 days, and so are notes about failed logins to your account, with time and browser. Closed reports are deleted after a year{{log|, entries in the log of the team after {{logDays}} days}}. Backups contain earlier versions for up to five weeks. Of deleted accounts, we keep only the number and the time for a year, so that a backup doesn't bring them back.

## Your rights

You can download your data in the settings at any time. You also have the right to information, correction, deletion, restriction, portability and objection, and you can complain to a data protection authority. [[Name the authority responsible for you.]]
`,
    imprint: `## Provider

[[Full name or company]]
[[Street and number]]
[[Postcode, town, country]]

## Contact

Email: [[address]]
[[Phone number or another fast way to reach you]]

## Point of contact under the Digital Services Act

Authorities and users can reach us at the email address above, in [[languages]].
`,
  },
  de: {
    terms: `## Wer dieses Forum anbietet

[[Name und Anschrift der Person oder Organisation, die das Forum betreibt]]

## Dein Konto

Mitmachen ist kostenlos. {{age|Du musst mindestens {{minAge}} Jahre alt sein.}}{{noage|[[Mindestalter, falls es eines gibt.]]}} Jeder hat ein Konto und behält das Passwort für sich. Du kannst dein Konto jederzeit in den Einstellungen löschen, ohne einen Grund zu nennen.

## Was du schreibst

Deine Texte und Bilder bleiben deine. Du erlaubst uns, sie zu speichern und in diesem Forum zu zeigen, solange sie hier stehen. Veröffentliche nur, woran du die Rechte hast.

In den [Regeln](/rules) steht, wie wir hier miteinander umgehen und was passiert, wenn sich jemand nicht daran hält.

## Was wir versprechen und was nicht

Wir betreiben das Forum sorgfältig, können aber nicht versprechen, dass es immer erreichbar ist. Aus gutem Grund können wir das Forum beenden oder ein Konto schließen und kündigen das an, wenn es möglich ist. [[Haftung: Lass diesen Teil prüfen, denn das Gesetz setzt Grenzen.]]

## Änderungen

Ändern sich diese Bedingungen in wichtigen Punkten, bitten wir dich um erneute Zustimmung, bevor du weiterschreibst.
`,
    rules: `## Kurz gesagt

Sei freundlich, bleib beim Thema und hilf anderen so, wie du dir selbst Hilfe wünschst.

## Was nicht erlaubt ist

- Beleidigungen, Drohungen, Diskriminierung und Belästigung
- Rechtswidrige Inhalte und Links dorthin
- Werbung ohne Erlaubnis des Teams
- Private Angaben über andere veröffentlichen
- Texte und Bilder, an denen du keine Rechte hast

## Wie wir moderieren

Dieses Forum moderieren Menschen. Die ersten Beiträge oder Links neuer Mitglieder können zurückgehalten werden, bis jemand aus dem Team sie angesehen hat. Verstößt etwas gegen diese Regeln, können wir es entfernen, verwarnen oder das Konto für eine Zeit oder dauerhaft sperren. Verwarnungen bringen Punkte, die verfallen. Ab einer bestimmten Zahl von Punkten folgt automatisch eine Sperre.

Wir sagen dir immer, was wir entschieden haben und warum. Du kannst innerhalb von sechs Monaten einmal widersprechen, auch wenn du gesperrt bist.

Siehst du etwas, das gegen die Regeln verstößt, nutze „Melden“ unter dem Beitrag. Für rechtswidrige Inhalte gibt es [ein Formular, das ohne Konto funktioniert](/report).

## Änderungen

Ändern sich diese Regeln in wichtigen Punkten, bitten wir dich um erneute Zustimmung.
`,
    privacy: `## Wer verantwortlich ist

[[Name, Anschrift und E-Mail-Adresse der Person oder Organisation, die das Forum betreibt]]

## Was wir speichern, wenn du das Forum nutzt

- **Dein Konto:** Name, E-Mail-Adresse, ein Passwort, das niemand zurücklesen kann (Hash), und was du selbst in dein Profil einträgst, zum Beispiel Bild, Ort oder Signatur
{{age}}- **Dein Alter:** nur dass du bestätigt hast, alt genug zu sein, kein Geburtsdatum
- **Was du schreibst:** Beiträge und ihre früheren Fassungen, private Nachrichten, Reaktionen, Abstimmungen, Meldungen und Widersprüche
- **Entwürfe und Dateien:** angefangene Texte bis zu 90 Tage und Dateien, die du hochlädst. Ort, Zeit und Kamera entfernen wir aus Fotos. Dateien, die du nirgends verwendest, werden nach einer Woche gelöscht
{{calendar}}- **Kalender:** deine Termine, Zusagen und Erinnerungen
- **Notizen des Teams** über Mitglieder, zum Beispiel zu früheren Problemen
- **Was du einrichtest:** Gefolgtes und Stummgeschaltetes, Lesezeichen, Gruppen, Abzeichen, bis wohin du gelesen hast und wer dich eingeladen hat
- **Hinweise des Browsers,** wenn du sie einschaltest: eine Adresse beim Dienst deines Browsers (zum Beispiel Google, Mozilla, Apple oder Microsoft). Dorthin schicken wir keine Inhalte, nur dass es etwas Neues gibt
- **Schlüssel und Verbindungen,** wenn du sie einrichtest: Passkeys (nur der öffentliche Teil), Schlüssel für die Programmierschnittstelle, deine Kennung bei einem anderen Dienst, mit dem du dich anmeldest, und bei welchen Seiten du dich mit deinem Konto von hier anmeldest. Diese Seiten bekommen nur, wozu du zugestimmt hast
- **Anmeldungen:** wann du dich angemeldet hast und mit welcher Art von Browser und System, zum Beispiel „Firefox auf Windows“, damit du deine Geräte wiedererkennst
- **Fehlgeschlagene Anmeldungen bei deinem Konto,** mit Zeit und Browser
- **Entscheidungen über dein Konto oder deine Beiträge,** mit Begründung, und ein Protokoll dessen, was das Team getan hat

In der Datenbank stehen keine IP-Adressen von Besuchern. Der Server behält sie nur kurz im Arbeitsspeicher, um Angriffe und Überlastung abzuwehren.
{{ip}}
{{ip}}Ausnahme: Wir sperren einzelne Adressen oder Bereiche, von denen aus das Forum angegriffen oder missbraucht wurde. Sie stehen in einer Liste, die nur Administratoren sehen.

[[Dein Webserver oder Hosting-Anbieter führt vielleicht eigene Protokolle mit IP-Adressen. Beschreibe, was protokolliert wird und wie lange.]]

## Warum, und auf welcher Rechtsgrundlage

Wir brauchen diese Daten, um dir das Forum bereitzustellen (Art. 6 Abs. 1 Buchst. b DSGVO) und um es sicher und rechtmäßig zu betreiben (Art. 6 Abs. 1 Buchst. c und f DSGVO). Für Neuigkeiten per E-Mail und Hinweise des Browsers brauchen wir deine Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO), die du jederzeit widerrufen kannst. [[Prüfe, ob das auf dein Forum zutrifft.]]

## Cookies

Wir verwenden nur Cookies, die das Forum braucht: \`sid\` hält dich angemeldet, \`dev\` erkennt deinen Browser wieder, damit wir dich vor unbekannten Anmeldungen warnen können, \`mfa\`, \`trip\` und \`visitor\` werden einige Minuten lang beim Anmelden gebraucht, \`lang\`, \`look\`, \`folded\`, \`closed\` und \`cookies\` merken sich deine Sprache, Hell oder Dunkel, eingeklappte Teile der Startseite, geschlossene Ankündigungen und dass du den Hinweis zu Cookies gelesen hast, \`text\` bewahrt einen Tag lang eine Antwort auf, die du vor der Registrierung geschrieben hast, und \`flash\` zeigt kurze Meldungen an. {{quiet|Es gibt kein Tracking und keine Werbung.}}{{consent|Mit deiner Einwilligung kommen {{consent}} dazu. Sie können weitere Cookies setzen, zum Beispiel \`_ga\`, \`_gcl_au\` oder \`__gads\`. Deine Einwilligung kannst du jederzeit über „Cookie-Einstellungen“ unten auf jeder Seite widerrufen.}}

## Wer sonst noch Daten bekommt

[[Hosting-Anbieter und E-Mail-Anbieter mit Anschrift. Gibt es einen Vertrag zur Auftragsverarbeitung?]]

{{counted}}Für Statistiken über Besuche lädt dein Browser {{counted}}. Dieser Dienst bekommt deine IP-Adresse, Angaben über deinen Browser und welche öffentlichen Seiten du öffnest. [[Anschrift des Anbieters, Rechtsgrundlage, Speicherdauer]]
{{counted}}
{{advertised}}Für Werbung lädt dein Browser {{advertised}} von Google. Google bekommt deine IP-Adresse, Angaben über deinen Browser und welche öffentlichen Seiten du öffnest. Die Werbung ist nicht personalisiert. [[Anschrift des Anbieters, Rechtsgrundlage, Speicherdauer]]
{{advertised}}
{{turnstile}}Auf der Seite für die Registrierung lädt dein Browser Turnstile von Cloudflare, das Menschen von Programmen unterscheidet. Dafür bekommt Cloudflare deine IP-Adresse und Angaben über deinen Browser. Wenn du das nicht möchtest, schalte JavaScript für diese Seite aus und beantworte stattdessen die Frage.
{{turnstile}}
{{captcha}}Auf der Seite für die Registrierung lädt dein Browser reCAPTCHA von Google, das Menschen von Programmen unterscheidet. Dafür bekommt Google deine IP-Adresse und Angaben über deinen Browser und dein Verhalten auf dieser Seite. Wenn du das nicht möchtest, schalte JavaScript für diese Seite aus und beantworte stattdessen die Frage.
{{captcha}}
{{spam}}Bei der Registrierung fragen wir die Datenbank von stopforumspam.com, ob deine Verbindung für Spam bekannt ist. Dafür werden deine IP-Adresse und ein Hash deiner E-Mail-Adresse dorthin geschickt.
{{spam}}
{{hooks}}Wir schicken neue öffentliche Beiträge und die Namen neuer Mitglieder an andere Dienste: [[welche, zum Beispiel Discord, und wofür]]
{{hooks}}
{{login}}Wenn du dich mit dem Konto eines anderen Dienstes anmeldest ({{services}}), erfährt dieser Dienst, dass du dich hier anmeldest, und wir bekommen deine Kennung, deinen Namen und deine E-Mail-Adresse von dort.
{{login}}
Öffentliche Beiträge kann jeder lesen, und Suchmaschinen können sie finden. {{direct|Enthält ein Beitrag ein Bild von einer anderen Website, lädt dein Browser es von dort, und diese Website sieht deine IP-Adresse.}}{{proxy|Bilder von anderen Websites lädt unser Server. Diese Websites erfahren also nicht, wer hier liest.}} Videos von YouTube oder Vimeo werden erst geladen, wenn du sie anklickst. Bei Links in öffentlichen Beiträgen ruft unser Server den Titel der Seite ab. Über dich erfährt die Website dabei nichts.

## Wie lange wir Daten behalten

Dein Konto bleibt, bis du es löschst. Das kannst du in den Einstellungen selbst tun. Deine Beiträge und privaten Nachrichten bleiben dann ohne deinen Namen stehen, außer du lässt auch ihren Text entfernen.{{unused| Konten, die {{unusedDays}} Tage lang niemand benutzt hat, löschen wir. 30 Tage vorher bekommst du eine E-Mail.}}{{unconfirmed| Konten, deren E-Mail-Adresse nach {{unconfirmedDays}} Tagen nicht bestätigt ist, löschen wir, wenn damit nichts geschrieben wurde.}} Nachrichten über das Kontaktformular und Meldungen ohne Konto löschen wir ein Jahr nach unserer Antwort. Technische Fehlermeldungen und Notizen über fehlgeschlagene Anmeldungen löschen wir nach 30 Tagen, abgeschlossene Meldungen nach einem Jahr{{log|, Einträge im Protokoll des Teams nach {{logDays}} Tagen}}. Sicherungskopien enthalten frühere Stände bis zu fünf Wochen lang. Von gelöschten Konten merken wir uns ein Jahr lang nur die Nummer und den Zeitpunkt, damit eine Sicherungskopie sie nicht zurückbringt.

## Deine Rechte

Du kannst deine Daten jederzeit in den Einstellungen herunterladen. Du hast außerdem das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch und kannst dich bei einer Datenschutzbehörde beschweren. [[Nenne die Behörde, die für dich zuständig ist.]]
`,
    imprint: `## Anbieter

[[Vollständiger Name oder Firma]]
[[Straße und Hausnummer]]
[[Postleitzahl, Ort, Land]]

## Kontakt

E-Mail: [[Adresse]]
[[Telefonnummer oder ein anderer schneller Weg zu dir]]

## Kontaktstelle nach dem Digital Services Act

Behörden und Nutzer erreichen uns unter der E-Mail-Adresse oben, auf [[Sprachen]].
`,
  },
};

function facts(): Record<string, string> {
  const s = settings(), services = db.all("SELECT name FROM login_services WHERE active = 1 ORDER BY name").map((x) => x.name).join(", "), yes = (x: unknown) => x ? "1" : "";
  const days = (n: string) => Number(n) > 0 ? n : "";
  const on = active(), named = (ids: ServiceId[]) => ids.map((x) => SERVICES[x].name).join(", ");
  return {
    minAge: days(s.minAge), age: days(s.minAge), noage: yes(!days(s.minAge)), calendar: yes(s.calendar !== "0"), spam: yes(s.spamDb !== "0"), captcha: yes(checkNow() === "recaptcha"), turnstile: yes(checkNow() === "turnstile"), quiet: yes(!on.length), counted: named(on.filter((x) => SERVICES[x].kind === "count")), advertised: named(on.filter((x) => SERVICES[x].kind === "ads")), consent: named(on.filter((x) => "cookies" in SERVICES[x] || s.servicesAsk !== "0")), login: services, services,
    ip: yes(db.get("SELECT 1 FROM rules WHERE kind = 'ip' LIMIT 1")), hooks: yes(db.get("SELECT 1 FROM webhooks WHERE active = 1 LIMIT 1")),
    proxy: yes(s.outsidePictures === "1"), direct: yes(s.outsidePictures !== "1"),
    unused: days(s.unusedDays), unusedDays: s.unusedDays, unconfirmed: days(s.unconfirmedDays), unconfirmedDays: s.unconfirmedDays, log: days(s.logDays), logDays: s.logDays,
  };
}
/** Empty for pages without one. */
export function starter(slug: string, language = settings().language): string {
  const f = facts(), text = (TEXTS[language.split("-")[0]] ?? TEXTS.en)[slug] ?? "";
  return text.replace(/^\{\{(\w+)\}\}(.*\n)/gm, (_, x, line) => f[x] ? line : "")
    .replace(/\{\{(\w+)\|((?:[^{}]|\{\{\w+\}\})*)\}\}/g, (_, x, part) => f[x] ? part : "").replace(/\{\{(\w+)\}\}/g, (_, x) => f[x] ?? "");
}
