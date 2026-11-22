import { renderGif } from "../gif.js";
import { assertSameHost, guardFor } from "../guard.js";
import { MAX_FRAMES } from "../recorder.js";
import { watchNavigation } from "../navigation.js";
import { parseRef } from "../tree.js";

const CLICKS = {
  left_click: ["left", 1, "Clicked"],
  right_click: ["right", 1, "Right-clicked"],
  double_click: ["left", 2, "Double-clicked"],
  triple_click: ["left", 3, "Triple-clicked"],
};
const DIRECTIONS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const SETTLING = new Set(["left_click", "right_click", "double_click", "triple_click", "type", "key"]);
const settles = (args) => SETTLING.has(args.action) && !(args.action === "type" && !String(args.text ?? "").includes("\n"));
const HOVER_SETTLE_MS = 300;
const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const done = () => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", done);
    resolve();
  };
  const timer = setTimeout(done, ms);
  signal?.addEventListener("abort", done, { once: true });
});
const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value ?? fallback));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const image = (shot) => ({ type: "image", data: shot.base64, mimeType: shot.mimeType });
const DOWNLOAD_POLLS = 100;

function base64Of(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function recordingNotes(state) {
  const notes = [];
  if (state.missed) notes.push(`${state.missed} frame(s) could not be captured: ${state.lastError}`);
  if (state.dropped) notes.push(`${state.dropped} action(s) after the ${MAX_FRAMES}-frame limit were not recorded`);
  return notes.length ? ` (${notes.join("; ")})` : "";
}

export function computerTool({ api, content, capture, images, recorder, render = renderGif, watch = watchNavigation }) {
  async function act(tab, frameId, op, opArgs, action) {
    let frame = frameId;
    let args = { ...opArgs, guard: await guardFor(api, tab, frameId, action) };
    for (let hop = 0; ; hop++) {
      const result = (await content.call(tab.id, frame, op, args)) ?? {};
      if (!result.redirect) return result;
      if (hop >= 4) throw new Error("Too many nested frames");
      await assertSameHost(api, tab, action);
      frame = result.redirect.frameId;
      args = { ...opArgs, x: result.redirect.x ?? opArgs.x, y: result.redirect.y ?? opArgs.y, guard: null };
    }
  }

  function pointerTarget(tab, args, action) {
    if (args.ref != null && args.coordinate != null) throw new Error(`${action}: provide either ref or coordinate, not both`);
    if (args.ref != null) {
      const { frameId, ref } = parseRef(args.ref);
      return { frameId, args: { ref }, label: args.ref };
    }
    if (!Array.isArray(args.coordinate) || args.coordinate.length !== 2) throw new Error(`${action}: coordinate [x, y] or ref is required`);
    const [x, y] = args.coordinate.map(Number);
    const css = capture.toCss(tab.id, [x, y]);
    return { frameId: 0, args: { x: css.x, y: css.y }, label: `at (${x}, ${y})` };
  }

  async function moveCursor(tabId, frameId, point) {
    if (frameId === 0 && point) await content.call(tabId, 0, "indicator.moveCursor", point).catch(() => {});
  }

  async function screenshotBlocks(tab, scale, sessionId) {
    const shot = await capture.screenshot(tab.id, { scale });
    const scaled = shot.width !== shot.frame.width ? `, scaled; coordinates use the ${shot.frame.width}x${shot.frame.height} frame` : "";
    return [{ type: "text", text: `Screenshot ${shot.width}x${shot.height} (jpeg)${scaled}. Image ID: ${images.add(sessionId, shot)}` }, image(shot)];
  }

  async function fullPageBlocks(tab, scale, sessionId) {
    const shot = await capture.fullPage(tab.id, { scale });
    const text = `Full page ${shot.page.width}x${shot.page.height} CSS px${shot.cut ? " (the page is larger and was cut)" : ""} as ${shot.width}x${shot.height} (jpeg). For reading only: its coordinates are not click targets. Image ID: ${images.add(sessionId, shot)}`;
    return [{ type: "text", text }, image(shot)];
  }

  async function perform(tab, args, signal, sessionId) {
    const { action } = args;
    if (CLICKS[action]) {
      const [button, count, verb] = CLICKS[action];
      const target = pointerTarget(tab, args, action);
      const result = await act(tab, target.frameId, "input.click", { ...target.args, button, count, modifiers: args.modifiers ?? "" }, action);
      await moveCursor(tab.id, target.frameId, result.point);
      let text = `${verb} ${target.label}`;
      // Page script that runs during the click can make the content script report any number of links.
      const [url, ...notOpened] = result.opened ?? [];
      if (url) {
        const opened = await api.tabs.create({ url, openerTabId: tab.id, windowId: tab.windowId, active: false });
        text += ` (link opened in new tab ${opened.id})`;
      }
      if (notOpened.length) text += ` → ${notOpened.length} more new-tab link(s) from this click were not opened`;
      return text;
    }
    switch (action) {
      case "screenshot":
        return args.full_page === true ? fullPageBlocks(tab, args.scale, sessionId) : screenshotBlocks(tab, args.scale, sessionId);
      case "zoom": {
        if (!Array.isArray(args.region) || args.region.length !== 4) throw new Error("zoom: region [x0, y0, x1, y1] is required");
        const region = args.region.map(Number);
        const shot = await capture.zoom(tab.id, region, { scale: args.scale });
        return [{ type: "text", text: `Zoomed region (${region[0]}, ${region[1]})-(${region[2]}, ${region[3]}) at ${shot.width}x${shot.height}. Image ID: ${images.add(sessionId, shot)}` }, image(shot)];
      }
      case "wait": {
        const seconds = Number(args.duration);
        if (!(seconds > 0 && seconds <= 30)) throw new Error("wait: duration must be between 0 and 30 seconds");
        await sleep(seconds * 1000, signal);
        return `Waited ${seconds} second(s)`;
      }
      case "hover": {
        const target = pointerTarget(tab, args, action);
        const result = await act(tab, target.frameId, "input.hover", target.args, action);
        await moveCursor(tab.id, target.frameId, result.point);
        await sleep(HOVER_SETTLE_MS, signal);
        return `Hovered ${target.label}`;
      }
      case "scroll": {
        const direction = DIRECTIONS[args.scroll_direction];
        if (!direction) throw new Error('scroll: scroll_direction must be "up", "down", "left" or "right"');
        const amount = clampInt(args.scroll_amount, 1, 10, 3);
        const target = pointerTarget(tab, args, action);
        await act(tab, target.frameId, "input.scroll", { ...target.args, dx: direction[0] * amount * 100, dy: direction[1] * amount * 100 }, action);
        await sleep(200);
        return [{ type: "text", text: `Scrolled ${args.scroll_direction} by ${amount} ${target.label}` }, ...(await screenshotBlocks(tab, 1, sessionId))];
      }
      case "scroll_to": {
        if (args.ref == null) throw new Error("scroll_to: ref is required");
        const { frameId, ref } = parseRef(args.ref);
        await act(tab, frameId, "input.scrollTo", { ref }, action);
        return `Scrolled ${args.ref} into view`;
      }
      case "left_click_drag": {
        if (!Array.isArray(args.start_coordinate) || !Array.isArray(args.coordinate)) throw new Error("left_click_drag: start_coordinate and coordinate are required");
        const [sx, sy] = args.start_coordinate.map(Number);
        const [ex, ey] = args.coordinate.map(Number);
        const from = capture.toCss(tab.id, [sx, sy]);
        const to = capture.toCss(tab.id, [ex, ey]);
        const result = await act(tab, 0, "input.drag", { fromX: from.x, fromY: from.y, toX: to.x, toY: to.y }, action);
        await moveCursor(tab.id, 0, result.point);
        return `Dragged from (${sx}, ${sy}) to (${ex}, ${ey})`;
      }
      case "type": {
        if (typeof args.text !== "string" || args.text === "") throw new Error("type: text is required");
        await act(tab, 0, "input.type", { text: args.text }, action);
        return `Typed ${JSON.stringify(args.text)}`;
      }
      case "paste": {
        if (typeof args.text !== "string" || args.text === "") throw new Error("paste: text is required");
        const result = await act(tab, 0, "input.paste", { text: args.text }, action);
        return `Pasted ${args.text.length} character(s)${result.handled ? " through the page's paste handler" : ""}`;
      }
      case "key": {
        if (typeof args.text !== "string" || !args.text.trim()) throw new Error("key: text is required");
        const repeat = clampInt(args.repeat, 1, 100, 1);
        const result = await act(tab, 0, "input.keys", { spec: args.text, repeat }, action);
        if (result.reload) {
          await api.tabs.reload(tab.id, { bypassCache: result.reload.bypassCache });
          return `Reloaded the tab${result.reload.bypassCache ? " (bypassing the cache)" : ""}`;
        }
        return `Pressed ${args.text}${repeat > 1 ? ` ×${repeat}` : ""}`;
      }
      default:
        throw new Error(`computer: unknown action "${action}"`);
    }
  }

  async function run({ tab, args, signal, sessionId }) {
    if (!settles(args)) return perform(tab, args, signal, sessionId);
    const navigation = watch(api, tab.id, { signal });
    let result;
    try {
      result = await perform(tab, args, signal, sessionId);
    } catch (err) {
      navigation.stop();
      throw err;
    }
    const suffix = await navigation.settle();
    return suffix ? `${result} ${suffix}` : result;
  }

  async function uploadImage({ tab, args, sessionId }) {
    const stored = images.get(sessionId, args.imageId);
    const name = args.filename || (stored.mimeType === "image/png" ? "image.png" : "image.jpg");
    const files = [{ name, mimeType: stored.mimeType, base64: stored.base64 }];
    const target = pointerTarget(tab, args, "upload_image");
    const result = await act(tab, target.frameId, "input.dropFiles", { ...target.args, files }, "upload_image");
    await moveCursor(tab.id, target.frameId, result.point);
    return result.text;
  }

  async function download(bytes, filename) {
    const url = URL.createObjectURL(new Blob([bytes], { type: "image/gif" }));
    try {
      const id = await api.downloads.download({ url, filename, saveAs: false, conflictAction: "uniquify" });
      for (let poll = 0; poll < DOWNLOAD_POLLS; poll++) {
        const [item] = await api.downloads.search({ id });
        if (item?.state === "complete") return item.filename;
        if (item?.state === "interrupted") throw new Error(`gif_creator: the download failed (${item.error})`);
        await sleep(100);
      }
      throw new Error("gif_creator: the download did not finish within 10 seconds");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function exportGif(tab, args, sessionId) {
    const state = recorder.stateOf(sessionId);
    if (!state.frames.length) throw new Error("gif_creator: no frames recorded yet; start_recording, use the browser, then export");
    if (args.coordinate == null && args.download !== true) throw new Error("gif_creator: export needs download: true, or a coordinate to drop the GIF on");
    const bytes = await render(state.frames, args.options ?? {});
    const filename = args.filename || `recording-${Date.now()}.gif`;
    const size = `${state.frames.length} frame(s), ${Math.round(bytes.length / 1024)} KB`;
    if (args.coordinate != null) {
      const target = pointerTarget(tab, { coordinate: args.coordinate }, "gif_creator");
      const files = [{ name: filename, mimeType: "image/gif", base64: base64Of(bytes) }];
      const result = await act(tab, target.frameId, "input.dropFiles", { ...target.args, files }, "gif_creator");
      return `${result.text} (${size})`;
    }
    return `Saved ${filename} (${size}) to ${await download(bytes, filename)}`;
  }

  async function gifCreator({ tab, args, sessionId }) {
    switch (args.action) {
      case "start_recording": {
        const kept = recorder.start(sessionId);
        return `Recording started${kept ? `, keeping ${kept} earlier frame(s)` : ""}. Take a screenshot now so the GIF starts from the current page.`;
      }
      case "stop_recording": {
        const state = recorder.stop(sessionId);
        return `Recording stopped with ${state.frames.length} frame(s)${recordingNotes(state)}.`;
      }
      case "clear":
        return `Discarded ${recorder.clear(sessionId)} frame(s)`;
      case "export":
        return exportGif(tab, args, sessionId);
      default:
        throw new Error('gif_creator: action must be "start_recording", "stop_recording", "export" or "clear"');
    }
  }

  return {
    computer: { tabScoped: true, run },
    upload_image: { tabScoped: true, run: uploadImage },
    gif_creator: { tabScoped: true, run: gifCreator },
  };
}
