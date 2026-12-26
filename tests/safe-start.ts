/** Started by extend.test.ts with SAFE_MODE: prints what still runs. */
import { listExtensions, loadExtensions, setEnabled } from "../src/extension.ts";
import { saveSettings } from "../src/settings.ts";
import { styleSheet } from "../src/style.ts";

saveSettings({ extensions: '["full"]', css: "x{}", theme: "modern" });
await loadExtensions();
console.log(JSON.stringify([listExtensions().some((x) => x.running), styleSheet(), (await setEnabled("full", true)).slice(0, 13), await setEnabled("full", false), listExtensions().some((x) => x.enabled)]));
