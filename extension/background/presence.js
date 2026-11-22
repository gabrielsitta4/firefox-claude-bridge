export function createPresence({ api, content, sessions, logs = null }) {
  const marked = new Set();
  const mark = (tabId) => {
    marked.add(tabId);
    logs?.watch(tabId);
  };
  const unmark = (tabId) => {
    marked.delete(tabId);
    logs?.unwatch(tabId);
  };

  async function stateOf(tab) {
    const sessionId = await sessions.sessionOfTab(tab);
    if (!sessionId) return null;
    return (await sessions.isStopped(sessionId)) ? "stopped" : "active";
  }

  // Tabs outside sessions are only messaged when they need clearing, so ordinary browsing costs nothing.
  async function refreshTab(tab) {
    const state = await stateOf(tab);
    if (!state && !marked.has(tab.id)) return;
    if (state) mark(tab.id);
    else unmark(tab.id);
    await content.call(tab.id, 0, "indicator.session", { state }).catch(() => {});
    await api.tabs.sendMessage(tab.id, { op: "dialogs.enable", args: { on: state === "active" } }).catch(() => {});
    await api.tabs.sendMessage(tab.id, { op: "consoleHook.enable", args: { on: state !== null } }).catch(() => {});
  }

  async function refreshTabs(tabs) {
    await Promise.all(tabs.map((tab) => refreshTab(tab).catch(() => {})));
  }

  return {
    refreshTab,
    refreshTabs,
    track: mark,
    async dialogsEnabled(tab) {
      const on = (await stateOf(tab)) === "active";
      if (on) mark(tab.id);
      return on;
    },
    async consoleEnabled(tab) {
      if (marked.has(tab.id)) return true;
      const on = (await stateOf(tab)) !== null;
      if (on) mark(tab.id);
      return on;
    },
    async stateFor(tab) {
      const state = await stateOf(tab);
      if (state) mark(tab.id);
      return state;
    },
    async refreshSession(sessionId) {
      await refreshTabs(await sessions.sessionTabs(sessionId));
    },
    install() {
      api.tabs.onUpdated.addListener((tabId, info, tab) => {
        if (info.status === "complete" || "groupId" in info) refreshTab(tab).catch(() => {});
      });
      api.tabs.onAttached.addListener((tabId) => {
        api.tabs.get(tabId).then(refreshTab).catch(() => {});
      });
      api.tabs.onCreated.addListener((tab) => {
        if (marked.has(tab.openerTabId)) mark(tab.id);
      });
      api.tabs.onRemoved.addListener((tabId) => marked.delete(tabId));
    },
  };
}
