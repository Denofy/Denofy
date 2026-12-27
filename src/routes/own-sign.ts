/** A small picture of one's own instead of a drawn sign, for team groups and badges. */
import type { Ctx } from "../http.ts";
import { html, type Raw } from "../html.ts";
import { tr } from "../i18n.ts";
import { kindOf, saveAsset, SMALL_SIGN } from "../style.ts";

/** `to` takes the picture, `to`/remove takes it away. */
export const ownSign = (to: string, now: string): Raw => html`<section class="panel form"><h2>Your own icon</h2>${now && html`<p class="logo-now"><img class="own-sign" src="${now}" alt="${tr("Your own icon")}"></p>`}
  <div data-asset="sign" data-to="${to}"><label class="btn quiet" for="a-sign">Choose file</label> <input class="sr" id="a-sign" type="file" accept=".ico,${SMALL_SIGN.types.join(",")}">
  <p class="hint" role="status">A small square picture, such as the favicon of your website. It is shown instead of the icon chosen above. ICO, PNG, SVG, WebP or JPEG up to 200 kB.</p></div>
  ${now && html`<form method="post" action="${to}/remove"><button class="btn quiet">Remove</button></form>`}</section>`;
export async function saveSign(c: Ctx, name: string): Promise<boolean> {
  const data = await c.raw(SMALL_SIGN.max), mime = kindOf(data);
  if (!SMALL_SIGN.types.includes(mime)) return false;
  saveAsset(name, mime, data);
  return true;
}
