import test from "node:test";
import assert from "node:assert/strict";
import { createPresence } from "../../extension/background/presence.js";

function setup() {
  const calls = [];
  const membership = new Map([[1, "s"], [2, "s"]]);
  const stopped = new Set();
  const sessions = {
    sessionOfTab: async (tab) => membership.get(tab.id) ?? null,
    isStopped: async (id) => stopped.has(id),
    sessionTabs: async (id) => [...membership].filter(([, s]) => s === id).map(([tabId]) => ({ id: tabId })),
  };
  const content = { call: async (tabId, frameId, op, args) => { calls.push([tabId, op, args.state]); } };
  const watched = new Set();
  const logs = { watch: (tabId) => watched.add(tabId), unwatch: (tabId) => watched.delete(tabId) };
  const presence = createPresence({ api: { tabs: { sendMessage: async (tabId, message) => { calls.push([tabId, message.op, message.args.on]); } } }, content, sessions, logs });
  return { presence, calls, membership, stopped, watched };
}

test("session tabs are told their state and other tabs are left alone", async () => {
  const { presence, calls } = setup();
  await presence.refreshTab({ id: 1 });
  await presence.refreshTab({ id: 9 });
  assert.deepEqual(calls, [[1, "indicator.session", "active"], [1, "dialogs.enable", true], [1, "consoleHook.enable", true]]);
});

test("a stopped session shows Resume in every tab, and a tab that left the session is cleared once", async () => {
  const { presence, calls, membership, stopped } = setup();
  stopped.add("s");
  await presence.refreshSession("s");
  assert.deepEqual(calls, [[1, "indicator.session", "stopped"], [2, "indicator.session", "stopped"], [1, "dialogs.enable", false], [2, "dialogs.enable", false], [1, "consoleHook.enable", true], [2, "consoleHook.enable", true]]);
  membership.delete(2);
  await presence.refreshTab({ id: 2 });
  await presence.refreshTab({ id: 2 });
  assert.deepEqual(calls.slice(6), [[2, "indicator.session", null], [2, "dialogs.enable", false], [2, "consoleHook.enable", false]]);
});

test("stateFor reports the state and marks the tab so a later departure clears it", async () => {
  const { presence, calls, membership } = setup();
  assert.equal(await presence.stateFor({ id: 1 }), "active");
  assert.equal(await presence.stateFor({ id: 9 }), null);
  membership.delete(1);
  await presence.refreshTab({ id: 1 });
  await presence.refreshTab({ id: 9 });
  assert.deepEqual(calls, [[1, "indicator.session", null], [1, "dialogs.enable", false], [1, "consoleHook.enable", false]]);
});

test("refreshTabs continues past a tab that fails", async () => {
  const { presence, calls, membership } = setup();
  membership.get = (id) => { if (id === 9) throw new Error("boom"); return Map.prototype.get.call(membership, id); };
  await presence.refreshTabs([{ id: 9 }, { id: 1 }, { id: 2 }]);
  assert.deepEqual(calls, [[1, "indicator.session", "active"], [2, "indicator.session", "active"], [1, "dialogs.enable", true], [2, "dialogs.enable", true], [1, "consoleHook.enable", true], [2, "consoleHook.enable", true]]);
});

test("dialog auto-answering is on only for tabs of a running session", async () => {
  const { presence, stopped } = setup();
  assert.equal(await presence.dialogsEnabled({ id: 1 }), true);
  assert.equal(await presence.dialogsEnabled({ id: 9 }), false);
  stopped.add("s");
  assert.equal(await presence.dialogsEnabled({ id: 1 }), false);
});

test("a tab that answered dialogsEnabled is switched off when it leaves the session", async () => {
  const { presence, calls, membership } = setup();
  assert.equal(await presence.dialogsEnabled({ id: 1 }), true);
  membership.delete(1);
  await presence.refreshTab({ id: 1 });
  assert.deepEqual(calls, [[1, "indicator.session", null], [1, "dialogs.enable", false], [1, "consoleHook.enable", false]]);
});

test("console and network are kept only for session tabs, stopped or not, until they leave", async () => {
  const { presence, membership, stopped, watched } = setup();
  assert.equal(await presence.consoleEnabled({ id: 9 }), false);
  assert.deepEqual([...watched], []);
  stopped.add("s");
  assert.equal(await presence.consoleEnabled({ id: 1 }), true);
  presence.track(2);
  assert.deepEqual([...watched], [1, 2]);
  membership.delete(1);
  await presence.refreshTab({ id: 1 });
  assert.deepEqual([...watched], [2]);
});

test("a tab opened from a session tab is recorded from its first request, and dropped if it stays outside the session", async () => {
  const listeners = {};
  const event = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
  const watched = new Set();
  const tabs = { onUpdated: event("updated"), onAttached: event("attached"), onCreated: event("created"), onRemoved: event("removed"), sendMessage: async () => {} };
  const sessions = { sessionOfTab: async (tab) => (tab.id === 1 ? "s" : null), isStopped: async () => false };
  const presence = createPresence({ api: { tabs }, content: { call: async () => {} }, sessions, logs: { watch: (id) => watched.add(id), unwatch: (id) => watched.delete(id) } });
  presence.install();
  presence.track(1);
  listeners.created({ id: 2, openerTabId: 1 });
  listeners.created({ id: 3, openerTabId: 8 });
  listeners.created({ id: 4 });
  assert.deepEqual([...watched], [1, 2]);
  assert.equal(await presence.consoleEnabled({ id: 2 }), true);
  listeners.updated(2, { status: "complete" }, { id: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...watched], [1]);
});

test("a tab moving into or out of a group is refreshed, and other updates before load completes are not", async () => {
  let onUpdated;
  const refreshed = [];
  const tabs = { onUpdated: { addListener: (fn) => { onUpdated = fn; } }, onAttached: { addListener: () => {} }, onCreated: { addListener: () => {} }, onRemoved: { addListener: () => {} }, sendMessage: async () => {} };
  const sessions = { sessionOfTab: async () => "s", isStopped: async () => false };
  createPresence({ api: { tabs }, content: { call: async (tabId) => { refreshed.push(tabId); } }, sessions }).install();
  onUpdated(1, { groupId: 5 }, { id: 1 });
  onUpdated(2, { title: "x" }, { id: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(refreshed, [1]);
});
