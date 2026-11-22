export const MAX_FRAMES = 200;
export const FRAME_SCALE = 0.6;
const NOT_RECORDED = new Set([
  "read_page", "find", "get_page_text", "read_console_messages", "read_network_requests",
  "gif_creator", "tabs_context_mcp", "tabs_create_mcp", "tabs_close_mcp", "browser_info",
]);
const CLICKS = new Set(["left_click", "right_click", "double_click", "triple_click"]);
const shorten = (text, max = 40) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function describeAction(tool, args = {}) {
  if (tool === "navigate") return { label: `navigate ${shorten(String(args.url ?? ""))}` };
  if (tool === "form_input") return { label: `fill ${args.ref}` };
  if (tool === "file_upload" || tool === "upload_image") return { label: `upload to ${args.ref ?? "drop target"}`, click: args.coordinate ?? null };
  if (tool === "javascript_tool") return { label: "run script" };
  if (tool !== "computer") return { label: tool };
  const { action } = args;
  const where = args.coordinate ? ` (${args.coordinate.map(Math.round).join(", ")})` : args.ref ? ` ${args.ref}` : "";
  if (CLICKS.has(action)) return { label: `${action.replace("_", " ")}${where}`, click: args.coordinate ?? null };
  if (action === "left_click_drag") return { label: "drag", drag: args.start_coordinate && args.coordinate ? { from: args.start_coordinate, to: args.coordinate } : null };
  if (action === "type") return { label: `type "${shorten(String(args.text ?? ""))}"` };
  if (action === "paste") return { label: `paste "${shorten(String(args.text ?? ""))}"` };
  if (action === "key") return { label: `key ${shorten(String(args.text ?? ""))}` };
  if (action === "scroll") return { label: `scroll ${args.scroll_direction}${where}` };
  if (action === "hover") return { label: `hover${where}`, click: null };
  if (action === "wait") return { label: `wait ${args.duration}s` };
  return { label: null };
}

export function createRecorder({ capture, now = Date.now }) {
  const sessions = new Map();

  function start(sessionId) {
    const state = sessions.get(sessionId) ?? { frames: [], missed: 0, dropped: 0 };
    state.recording = true;
    sessions.set(sessionId, state);
    return state.frames.length;
  }

  function stop(sessionId) {
    const state = sessions.get(sessionId);
    if (state) state.recording = false;
    return state ?? { frames: [], missed: 0, dropped: 0 };
  }

  function clear(sessionId) {
    const count = sessions.get(sessionId)?.frames.length ?? 0;
    sessions.delete(sessionId);
    return count;
  }

  const stateOf = (sessionId) => sessions.get(sessionId) ?? { frames: [], missed: 0, dropped: 0, recording: false };

  async function record({ sessionId, tab, tool, args }) {
    const state = sessions.get(sessionId);
    if (!state?.recording || NOT_RECORDED.has(tool)) return;
    if (state.frames.length >= MAX_FRAMES) {
      state.dropped++;
      return;
    }
    try {
      const shot = await capture.screenshot(tab.id, { scale: FRAME_SCALE });
      state.frames.push({ base64: shot.base64, mimeType: shot.mimeType, width: shot.width, height: shot.height, frame: shot.frame, at: now(), ...describeAction(tool, args) });
    } catch (err) {
      state.missed++;
      state.lastError = err.message;
    }
  }

  return { start, stop, clear, stateOf, record };
}
