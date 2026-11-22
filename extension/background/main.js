import { createActivity } from "./activity.js";
import { createCapture } from "./capture.js";
import { createContent } from "./content.js";
import { createControl } from "./control.js";
import { createDialogLog } from "./dialogs.js";
import { createDispatcher } from "./dispatch.js";
import { createImageStore } from "./images.js";
import { createLogStore, installLogListeners } from "./logs.js";
import { connectNative } from "./native.js";
import { createPresence } from "./presence.js";
import { createRecorder } from "./recorder.js";
import { createSessions } from "./sessions.js";
import { readSettings } from "./settings.js";
import { browserTools } from "./tools/browser.js";
import { logTools } from "./tools/logs.js";
import { pageTools } from "./tools/page.js";
import { computerTool } from "./tools/computer.js";
import { scriptTools } from "./tools/script.js";
import { tabTools } from "./tools/tabs.js";

const api = browser;
const content = createContent(api);
// Zen copies every tab into every normal window, so a window of its own would hold all of the user's tabs.
// Zen reports its name as "Firefox" and adds a zen field.
const zen = api.runtime.getBrowserInfo().then((info) => info.zen != null, () => false);
const grouped = async () => (await zen) || (await readSettings(api)).useTabGroup;
const sessions = createSessions(api, { grouped, onLoaded: (sessionId) => { presence.refreshSession(sessionId).catch(() => {}); } });
const activity = createActivity({ api, content });
const capture = createCapture({ api, content });
const store = createLogStore();
const presence = createPresence({ api, content, sessions, logs: installLogListeners(api, store) });
const dialogs = createDialogLog();
const images = createImageStore();
const recorder = createRecorder({ capture });
const control = createControl({
  sessions,
  onChange: (sessionId) => presence.refreshSession(sessionId),
  onClosed: (tabs, sessionId) => {
    images.clear(sessionId);
    recorder.clear(sessionId);
    return presence.refreshTabs(tabs);
  },
});
presence.install();

api.tabs.onCreated.addListener((tab) => {
  sessions.adoptOpened(tab).catch(() => {});
});
api.tabs.onRemoved.addListener((tabId) => dialogs.removeTab(tabId));
api.windows.onRemoved.addListener((windowId) => {
  sessions.windowRemoved(windowId).then((tabs) => presence.refreshTabs(tabs)).catch(() => {});
});
api.runtime.onMessage.addListener((msg, sender) => {
  if (!sender.tab) return undefined;
  if (msg?.type === "dialog") {
    sessions.sessionOfTab(sender.tab).then((sessionId) => {
      if (sessionId) dialogs.add(sender.tab.id, sessionId, msg);
    }).catch(() => {});
  }
  if (msg?.type === "dialogs.query") return presence.dialogsEnabled(sender.tab).then((on) => ({ on }));
  if (msg?.type === "console.query") return presence.consoleEnabled(sender.tab).then((on) => ({ on }));
  if (msg?.type === "indicator.query") return presence.stateFor(sender.tab).then((state) => ({ state }));
  if (msg?.type === "control") {
    sessions.sessionOfTab(sender.tab).then((sessionId) => {
      if (!sessionId) return undefined;
      return msg.action === "resume" ? control.resume(sessionId) : control.stop(sessionId);
    }).catch(() => {});
  }
  return undefined;
});

const tools = {
  ...tabTools({ api, sessions }),
  ...pageTools({ api, content }),
  ...computerTool({ api, content, capture, images, recorder }),
  ...logTools({ store }),
  ...scriptTools({ api }),
  ...browserTools({ api }),
};

let native = null;
const dispatch = createDispatcher({ tools, sessions, activity, control, dialogs, recorder, presence, send: (msg) => native.send(msg) });
native = connectNative({ api, name: "firefox_claude_bridge", onMessage: dispatch });
