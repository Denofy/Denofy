import { html, type Extension } from "../../../src/extension.ts";

export default {
  setup(api) {
    api.style("top.css");
    api.script("top.js");
    // A normal link, so that it also works without JavaScript. The script only hides it while it isn't needed
    api.block("page.bottom", () => html`<a class="to-top btn quiet small" href="#">Back to the top</a>`);
  },
} satisfies Extension;
