/**
 * Passwords that everybody tries first. No long list from a leak, but the words and patterns those lists are made of:
 * "Password123!", "p4ssw0rd2024", "qwertz12345" and "1111111111" are found, and nothing is sent anywhere.
 * A word inside a longer password is fine. Only passwords that consist of nothing else are refused.
 * The server decides with it, and the page for a new password shows the same answer while typing.
 */

const WORDS = new Set(`
password passwort passwords passwörter passwd pass kennwort geheim geheimnis secret topsecret private privat admin administrator administration root
user username benutzer benutzername login logon letmein letmeinnow welcome willkommen hello hallo hellohello halloballo halloleute helloworld hallowelt
changeme changeit changemenow default standard guest gast test tester testing testtest demo example beispiel sample temp temporary
master superuser supervisor system server computer internet website forum forums community moderator member mitglied denofy
iloveyou iloveu ilovemyself iloveme loveyou lovelove lovely love loveme ichliebedich ichliebdich liebe liebling schatz schatzi mausi hasi
sunshine sonnenschein princess prinzessin princesa rainbow regenbogen flower flowers blume butterfly schmetterling angel angels engel
dragon drache monkey tiger lion loewe löwe panda shadow phoenix eagle falcon wolf hund katze kitty kitten puppy hamster pferd horse
football fussball fußball baseball basketball softball hockey soccer handball tennis volleyball liverpool chelsea arsenal barcelona realmadrid
bayern bayernmuenchen bayernmünchen dortmund borussia schalke hamburg berlin muenchen münchen koeln köln stuttgart frankfurt wien zuerich zürich
deutschland germany oesterreich österreich austria schweiz switzerland england london america american canada australia
superman batman spiderman ironman starwars startrek pokemon pikachu minecraft fortnite roblox naruto matrix hogwarts harrypotter
michael michelle jennifer jessica ashley daniel thomas andreas stefan alexander christian sebastian matthias markus martin peter
nicole sandra sabine melanie charlie jordan hannah sophie robert anthony andrew joshua matthew
mustang ferrari porsche mercedes corvette harley yamaha google facebook instagram youtube twitter microsoft windows apple samsung android
freedom freiheit whatever nothing trustno trustnoone nopassword keinpasswort ihatepasswords mypassword meinpasswort newpassword neuespasswort
yourpassword deinpasswort oldpassword altespasswort thepassword thisisapassword dasisteinpasswort dasistmeinpasswort passwordpassword passwortpasswort
summer sommer winter spring autumn herbst fruehling frühling january januar february februar march april june juni july juli august september october oktober november december dezember
monday montag friday freitag sunday sonntag blink creative cookie chocolate schokolade cheese kaese käse pepper ginger banana banane orange
jesus jesuschrist christ blessed heaven money success killer hunter ranger soldier asshole arschloch fuckyou fuckoff scheisse scheiße bitch
abc abcd abcdef qwerty qwertz azerty asdf asdfgh correcthorsebatterystaple
`.trim().split(/\s+/));

/** What lies side by side on a keyboard or in the alphabet, there and back. */
const ROWS = ["01234567890", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "qwertzuiopü", "azertyuiop", "asdfghjklöä", "zxcvbnm", "yxcvbnm", "1qaz2wsx3edc4rfv5tgb6yhn7ujm", "1qay2wsx3edc4rfv5tgb6zhn7ujm", "1q2w3e4r5t6y7u8i9o0p", "1q2w3e4r5t6z7u8i9o0p", "qazwsxedcrfvtgbyhnujm", "qaywsxedcrfvtgbzhnujm"]
  .flatMap((r) => [r, [...r].reverse().join("")]);
const RUNS = 4;

/** Whether it is made of a few runs of neighbours, such as "qwertz12345" or "123qweasd". Shorter runs than three don't count. */
function onlyRuns(s) {
  let at = 0;
  for (let n = 0; at < s.length; n++) {
    if (n === RUNS) return false;
    let longest = 0;
    for (const r of ROWS) for (let k = Math.max(3, longest + 1); at + k <= s.length && r.includes(s.slice(at, at + k)); k++) longest = k;
    if (!longest) return false;
    at += longest;
  }
  return true;
}
/** "1111111111", "abababababa" and "123123123123" */
const repeats = (s) => [1, 2, 3, 4].some((n) => s.length >= 2 * n && s === s.slice(0, n).repeat(Math.ceil(s.length / n)).slice(0, s.length));

const LETTER = { "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s", "!": "i" };
/** A word as it is meant: "p4$$w0rd" is "password". The 1 stands for i or l. */
const readings = (s) => ["i", "l"].map((one) => s.replace(/[034578@$!]/g, (x) => LETTER[x]).replaceAll("1", one).replace(/[^\p{L}\p{N}]/gu, ""));
/** Up to six more signs around a word, such as a year, or a row like 123456789 don't help. */
const cheap = (s) => s.length <= 6 || onlyRuns(s.replace(/[^\p{L}\p{N}]/gu, "")) || repeats(s);

/**
 * `own` are words that are easy to guess for this account, such as the name of the member and of the forum.
 * @param {string} password
 * @param {string[]} own
 * @returns {boolean}
 */
export function isCommon(password, own = []) {
  const p = password.normalize("NFKC").toLowerCase().trim(), bare = p.replace(/[^\p{L}\p{N}]/gu, "");
  if (!bare || new Set(p).size < 3 || repeats(p) || repeats(bare) || onlyRuns(bare)) return true;
  const mine = new Set(own.flatMap((w) => readings(w.normalize("NFKC").toLowerCase())).filter((w) => w.length >= 3));
  const known = (w) => WORDS.has(w) || mine.has(w);
  const all = (w) => known(w) || [2, 3, 4].some((n) => w.length % n === 0 && known(w.slice(0, w.length / n)) && w === w.slice(0, w.length / n).repeat(n));
  // Signs around the word are cut off first, or the digits of "password2024" would be read as letters
  const [, before, word, after] = /^([^\p{L}]*)(.*?)([^\p{L}]*)$/su.exec(p);
  return readings(p).some(all) || (cheap(before + after) && readings(word).some(all));
}
