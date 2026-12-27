/** A few words of a member below their posts. Kept small: no pictures, headings or cards. */
import { render } from "./forum.ts";
import { html, raw, type Raw } from "./html.ts";
import { tr } from "./i18n.ts";
import { plain } from "./seo.ts";
import { settings } from "./settings.ts";

export const MAX_SIGNATURE = 300, MAX_LINES = 4;
export const signaturesOn = () => settings().signatures === "1";
const small = (markup: string) => !/<(?!\/?(?:p|br|a|strong|em|del|s|code)\b)/i.test(markup);

export function signatureProblem(text: string): string {
  if (text.length > MAX_SIGNATURE) return tr`A signature can have at most ${MAX_SIGNATURE} characters.`;
  if (text.split("\n").filter((l) => l.trim()).length > MAX_LINES) return tr`A signature can have at most ${MAX_LINES} lines.`;
  return small(render(text).html) ? "" : tr("A signature can hold text and links, but no pictures, headings, lists or previews.");
}
/** `u` needs signature, post_count and is_staff. Links of new members don't work here, as their posts with links are reviewed, too. */
export function signatureOf(u: { signature: string; post_count: number; is_staff: number }): Raw | "" {
  if (!u.signature) return "";
  const { html: markup } = render(u.signature), trusted = u.is_staff || u.post_count >= Number(settings().holdLinks);
  return html`<div class="signature">${trusted && small(markup) ? raw(markup) : html`<p>${plain(markup)}</p>`}</div>`;
}
