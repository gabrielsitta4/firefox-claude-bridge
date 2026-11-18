import { readSettings, writeSettings } from "../background/settings.js";

const box = document.getElementById("use-tab-group");
box.checked = (await readSettings(browser)).useTabGroup;
box.addEventListener("change", () => writeSettings(browser, { useTabGroup: box.checked }));
