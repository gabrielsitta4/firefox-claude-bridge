import { STOPPED_MESSAGE } from "./control.js";

export function createDispatcher({ tools, sessions, activity, control, dialogs, send, recorder = null, presence = null }) {
  const tabQueues = new Map();

  function enqueue(tabId, signal, fn) {
    const previous = tabQueues.get(tabId) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    let release;
    const stopped = new Promise((resolve) => { release = resolve; });
    signal.addEventListener("abort", release, { once: true });
    const settled = Promise.race([run.catch(() => {}), stopped]);
    tabQueues.set(tabId, settled);
    settled.then(() => {
      signal.removeEventListener("abort", release);
      if (tabQueues.get(tabId) === settled) tabQueues.delete(tabId);
    });
    return run;
  }

  async function execute({ sessionId, tool, args = {} }) {
    const def = tools[tool];
    if (!def) throw new Error(`Unknown tool: ${tool}`);
    return control.run(sessionId, (signal) => {
      if (!def.tabScoped) return def.run({ sessionId, args, signal });
      const tabId = typeof args.tabId === "string" && /^\d+$/.test(args.tabId) ? Number(args.tabId) : args.tabId;
      if (!Number.isInteger(tabId)) throw new Error(`${tool}: tabId must be an integer`);
      return enqueue(tabId, signal, async () => {
        if (signal.aborted) throw new Error(STOPPED_MESSAGE);
        const tab = await sessions.ownedTab(sessionId, tabId);
        presence?.track(tab.id);
        await sessions.activate(tab);
        activity.start(tab.id);
        try {
          const content = toContent(await def.run({ sessionId, args: { ...args, tabId }, tab, signal }));
          await recorder?.record({ sessionId, tab, tool, args });
          // Stop already rejected this call, so its dialog reports wait for the next one.
          if (signal.aborted) return content;
          return [...content, ...dialogs.take(tab.id, sessionId).map((text) => ({ type: "text", text }))];
        } finally {
          activity.end(tab.id);
        }
      });
    });
  }

  async function notes({ sessionId, tool }) {
    if (tool === "tabs_context_mcp") return [];
    const changes = await sessions.tabChanges(sessionId).catch(() => "");
    return changes ? [{ type: "text", text: changes }] : [];
  }

  return async function dispatch(msg) {
    if (msg.type === "session_closed") {
      await control.close(msg.sessionId);
      return;
    }
    if (msg.type !== "call") return;
    let reply;
    try {
      reply = { content: toContent(await execute(msg)), isError: false };
    } catch (err) {
      reply = { content: [{ type: "text", text: err?.message || String(err) }], isError: true };
    }
    reply.content.push(...(await notes(msg)));
    send({ type: "result", id: msg.id, ...reply });
  };
}

function toContent(value) {
  if (typeof value === "string") return [{ type: "text", text: value }];
  if (Array.isArray(value)) return [...value];
  throw new Error("Tool returned an unsupported result");
}
