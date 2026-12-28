import { html, tr, type Extension } from "../../../src/extension.ts";

const DAY = 86_400_000;

export default {
  setup(api) {
    // Administrators place it under Admin, Widgets, as often as they like. Every one has its own answers
    api.widget("days", {
      label: "Countdown",
      description: "Counts the days to a date.",
      settings: [
        { name: "what", label: "What happens then", value: "Summer party" },
        { name: "date", label: "Date", value: "2030-07-01", hint: "Year, month and day, for example 2030-07-01" },
        { name: "after", label: "Show it when the day is over", type: "yesno", value: "0" },
      ],
      show: (_c, option) => {
        const days = Math.ceil((Date.parse(option("date")) - Date.now()) / DAY);
        // Returning nothing hides the box
        if (Number.isNaN(days) || (days < 0 && option("after") !== "1")) return;
        return html`<p><strong>${option("what")}</strong><br>${days > 1 ? tr`${days} days left` : days === 1 ? tr("Tomorrow") : days === 0 ? tr("Today") : tr("Already over")}</p>`;
      },
    });
  },
} satisfies Extension;
