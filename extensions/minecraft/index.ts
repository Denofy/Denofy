import { readFileSync } from "node:fs";
import type { Extension } from "../../src/extension.ts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

/** Shows how an extension brings a theme along, with pictures and a font of its own. tools/minecraft-art.ts draws both. */
export default {
  setup(api) {
    // With the version in their address, browsers keep the files until the next version of the extension.
    const { version } = JSON.parse(read("extension.json"));
    const css = read("theme.css").replace(/url\("([\w.-]+)"\)/g, (_, file) => `url("/ext/minecraft/${file}?v=${version}")`);
    api.theme("blocks", { ...JSON.parse(read("theme.json")), description: "Clear blocks and pixel letters, with grass along the header. Red is the Nether, violet the End.", version, css });
  },
} satisfies Extension;
