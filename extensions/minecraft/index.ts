import { readFileSync } from "node:fs";
import { html, tr, type Extension } from "../../src/extension.ts";
import { levelOf } from "./levels.ts";
import { watchServers } from "./servers.ts";

const file = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

/** A theme with pictures and a font of its own, the status of Minecraft servers, and levels for members. */
export default {
  setup(api) {
    // With the version in their address, browsers keep the files until the next version of the extension.
    const { version } = JSON.parse(file("extension.json"));
    const css = file("theme.css").replace(/url\("([\w.-]+)"\)/g, (_, name) => `url("/ext/minecraft/${name}?v=${version}")`);
    api.theme("blocks", { ...JSON.parse(file("theme.json")), description: "Clear blocks and pixel letters, with grass along the header. Light and dark, in green, red and violet.", version, css });

    api.settings([
      { name: "servers", label: "Your Minecraft servers, one per line", type: "long", max: 1000, hint: "Name and address with a vertical line between them, up to five. Example: Survival | play.example.org. Only the Java Edition. The forum asks them every minute. Servers in your own network also need PRIVATE_NETWORK=1." },
      { name: "place", label: "Where their status is shown", type: "choice", value: "home", choices: [["home", "Beside the forums on the first page"], ["widget", "Only where I place it under Admin, Widgets"]] },
      { name: "names", label: "Show who is playing", type: "yesno", value: "0", hint: "Some of the names, as the server tells them to everybody." },
      { name: "levels", label: "Show levels beside posts", type: "yesno", value: "1", hint: "Members gain experience with every post. Only counts while the levels of the forum are off, see Admin, Badges." },
    ]);
    api.style("extras.css"); api.script("extras.js");

    const { box, checkAll } = watchServers(api);
    api.every(1, checkAll);
    api.block("home.aside", () => { const body = api.option("place") === "home" && box(); return body && html`<section class="panel box widget"><h2>Minecraft server</h2>${body}</section>`; });
    api.widget("servers", { label: "Minecraft server", description: "Whether your Minecraft servers are online, and how many people are playing.", show: box });

    api.block("post.author", (_, { post }) => {
      if ("level" in post) return; // The forum shows levels of its own
      if (api.option("levels") !== "1" || !post.user_id || typeof post.post_count !== "number") return;
      const { level, part } = levelOf(post.post_count), name = tr`Level ${level}`;
      return html`<span class="mc-level"><span>${name}</span><progress max="100" value="${part}" aria-label="${tr("Experience until the next level")}"></progress></span>`;
    });
  },
} satisfies Extension;
