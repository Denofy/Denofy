/** Terms of use, rules, privacy policy, imprint and the text above the contact form. */
import { db, type Row } from "./db.ts";
import { infoOf } from "./files.ts";
import { renderMarkdown } from "./markdown.ts";
import { AGREED, saveSettings, settings, type Agreed } from "./settings.ts";

export const PAGES: Record<string, { title: string; hint: string }> = {
  rules: { title: "Rules", hint: "New members agree to them when they sign up." },
  terms: { title: "Terms of use", hint: "The contract between you and your members. They agree to it when they sign up." },
  privacy: { title: "Privacy", hint: "Describes what this software really stores. Add what is specific to you." },
  imprint: { title: "Imprint", hint: "Required in some countries, for example Germany and Austria." },
  contact: { title: "Contact", hint: "Optional text above the contact form. The form also works without it." },
};
export type Slug = keyof typeof PAGES;

export const page = (slug: string): Row | undefined => db.get("SELECT * FROM pages WHERE slug = ?", slug);
export const published = (): Set<string> => new Set(db.all("SELECT slug FROM pages").map((r) => r.slug));

/** Returns an error message or an empty string. An empty text takes the page offline. */
export function savePage(slug: string, body: string, agreeAgain: boolean): string {
  if (body.includes("[[")) return "Fill in or remove the parts in [[double brackets]] first.";
  if (body.length > 60_000) return "The text is too long.";
  const now = Date.now();
  db.tx(() => {
    if (!body) db.run("DELETE FROM pages WHERE slug = ?", slug);
    // The page title is the h1, so "##" in the text becomes h2.
    else db.put("pages", ["slug"], { slug, body, updated_at: now,
      html: renderMarkdown(body, () => undefined, { file: infoOf }).html.replace(/(<\/?h)([3-6])>/g, (_, tag, n) => `${tag}${Math.max(2, n - 2)}>`) });
    if (isAgreed(slug) && (agreeAgain || !body)) saveSettings({ [`${slug}Since`]: body ? String(now) : "0" });
  });
  return "";
}

/* ---------- Agreeing ---------- */

export const isAgreed = (slug: string): slug is Agreed => (AGREED as readonly string[]).includes(slug);
/** The published pages new members agree to. */
export const toAgree = (): Agreed[] => { const live = published(); return AGREED.filter((p) => live.has(p)); };
/** Those that changed since this member last agreed. */
export const changedFor = (u: Row): Agreed[] => { const s = settings(); return toAgree().filter((p) => Number(s[`${p}Since`]) > (u.rules_at ?? 0)); };
/** Counts for all of these pages, as they are now. */
export const agree = (userId: number) => db.run("UPDATE users SET rules_at = ? WHERE id = ?", Date.now(), userId);
