import test from "node:test";
import assert from "node:assert/strict";
import { computerTool } from "../../extension/background/tools/computer.js";
import { createImageStore } from "../../extension/background/images.js";

function setup(replies = {}, { suffix = "" } = {}) {
  const calls = [];
  const created = [];
  const grouped = [];
  const api = {
    tabs: {
      get: async () => ({ id: 1, url: "https://a.test/" }),
      create: async (props) => { created.push(props); return { id: 50 + created.length }; },
      group: async (props) => { grouped.push(props); },
      reload: async (id, props) => { calls.push(["reload", id, props]); },
    },
  };
  const content = {
    call: async (tabId, frameId, op, args) => {
      calls.push([frameId, op, args]);
      const reply = replies[`${frameId}:${op}`];
      return typeof reply === "function" ? reply(args) : reply ?? {};
    },
  };
  const capture = {
    toCss: (tabId, [x, y]) => ({ x: x * 2, y: y * 2 }),
    screenshot: async () => ({ base64: "AAAA", mimeType: "image/jpeg", width: 640, height: 400, frame: { width: 640, height: 400 } }),
    zoom: async () => ({ base64: "BBBB", mimeType: "image/png", width: 300, height: 200 }),
    fullPage: async () => ({ base64: "CCCC", mimeType: "image/jpeg", width: 500, height: 1500, page: { width: 1280, height: 3840 }, cut: false }),
  };
  const watched = [];
  const watch = (_api, tabId) => {
    const watcher = { tabId, stopped: false, settle: async () => suffix, stop() { watcher.stopped = true; } };
    watched.push(watcher);
    return watcher;
  };
  const images = createImageStore();
  const { computer, upload_image } = computerTool({ api, content, capture, images, watch });
  const tab = { id: 1, url: "https://a.test/", windowId: 3, groupId: 9 };
  return {
    run: (args, signal) => computer.run({ tab, args, signal, sessionId: "s1" }),
    upload: (args, sessionId = "s1") => upload_image.run({ tab, args, sessionId }),
    calls, created, grouped, watched, images,
  };
}

test("coordinate clicks map to CSS pixels, accept numeric strings and carry the host guard", async () => {
  const { run, calls } = setup();
  assert.equal(await run({ action: "left_click", coordinate: ["10", "20"] }), "Clicked at (10, 20)");
  assert.deepEqual(calls[0], [0, "input.click", { x: 20, y: 40, button: "left", count: 1, modifiers: "", guard: { host: "a.test", action: "left_click" } }]);
});

test("ref and coordinate together are rejected and a missing target is explained", async () => {
  const { run } = setup();
  await assert.rejects(run({ action: "left_click", ref: "ref_1", coordinate: [1, 1] }), /either ref or coordinate, not both/);
  await assert.rejects(run({ action: "hover" }), /coordinate \[x, y\] or ref is required/);
});

test("frame-prefixed refs go straight to their frame with the host checked by the background", async () => {
  const { run, calls } = setup();
  assert.equal(await run({ action: "double_click", ref: "f7_ref_3" }), "Double-clicked f7_ref_3");
  assert.deepEqual(calls[0], [7, "input.click", { ref: "f7_ref_3", button: "left", count: 2, modifiers: "", guard: null }]);
});

test("cross-origin redirects are followed into the frame with local coordinates", async () => {
  const { run, calls } = setup({ "0:input.click": { redirect: { frameId: 7, x: 5, y: 6 } } });
  await run({ action: "left_click", coordinate: [10, 20] });
  assert.deepEqual(calls.slice(0, 2).map((c) => [c[0], c[1]]), [[0, "input.click"], [7, "input.click"]]);
  assert.deepEqual(calls[1][2], { x: 5, y: 6, button: "left", count: 1, modifiers: "", guard: null });
});

test("links that would open a new tab open in the clicked tab's window", async () => {
  const { run, created, grouped } = setup({ "0:input.click": { opened: ["https://b.test/"], point: { x: 1, y: 2 } } });
  assert.equal(await run({ action: "left_click", ref: "ref_4" }), "Clicked ref_4 (link opened in new tab 51)");
  assert.deepEqual(created, [{ url: "https://b.test/", openerTabId: 1, windowId: 3, active: false }]);
  assert.deepEqual(grouped, []);
});

test("a click opens at most one new tab and says how many new-tab links it did not open", async () => {
  const opened = Array.from({ length: 40 }, (_, i) => `https://evil.test/${i}`);
  const { run, created } = setup({ "0:input.click": { opened, point: { x: 1, y: 2 } } });
  assert.equal(await run({ action: "left_click", ref: "ref_4" }), "Clicked ref_4 (link opened in new tab 51) → 39 more new-tab link(s) from this click were not opened");
  assert.deepEqual(created, [{ url: "https://evil.test/0", openerTabId: 1, windowId: 3, active: false }]);
});

test("reload chords reload the tab and other keys report what was pressed", async () => {
  const { run, calls } = setup({ "0:input.keys": (args) => (args.spec === "cmd+shift+r" ? { reload: { bypassCache: true } } : {}) });
  assert.equal(await run({ action: "key", text: "cmd+shift+r" }), "Reloaded the tab (bypassing the cache)");
  assert.deepEqual(calls.find((c) => c[0] === "reload"), ["reload", 1, { bypassCache: true }]);
  assert.equal(await run({ action: "key", text: "Tab", repeat: "3" }), "Pressed Tab ×3");
});

test("screenshot, scroll and zoom return image blocks and bad input is rejected", async () => {
  const { run } = setup();
  assert.deepEqual(await run({ action: "screenshot" }), [{ type: "text", text: "Screenshot 640x400 (jpeg). Image ID: img_1" }, { type: "image", data: "AAAA", mimeType: "image/jpeg" }]);
  assert.deepEqual(await run({ action: "screenshot", full_page: true }), [{ type: "text", text: "Full page 1280x3840 CSS px as 500x1500 (jpeg). For reading only: its coordinates are not click targets. Image ID: img_2" }, { type: "image", data: "CCCC", mimeType: "image/jpeg" }]);
  const scrolled = await run({ action: "scroll", coordinate: [1, 1], scroll_direction: "down" });
  assert.equal(scrolled[0].text, "Scrolled down by 3 at (1, 1)");
  assert.equal(scrolled.at(-1).type, "image");
  assert.equal((await run({ action: "zoom", region: [0, 0, 10, 10] }))[1].mimeType, "image/png");
  await assert.rejects(run({ action: "scroll", coordinate: [1, 1], scroll_direction: "sideways" }), /scroll_direction must be/);
  await assert.rejects(run({ action: "wait", duration: 31 }), /between 0 and 30/);
  await assert.rejects(run({ action: "teleport" }), /unknown action "teleport"/);
});

test("clicks, typing and keys report the navigation they started", async () => {
  const { run, watched } = setup({}, { suffix: '→ Navigated to https://b.test/ — "B"' });
  assert.equal(await run({ action: "left_click", coordinate: [1, 1] }), 'Clicked at (1, 1) → Navigated to https://b.test/ — "B"');
  assert.equal(await run({ action: "type", text: "hi\n" }), 'Typed "hi\\n" → Navigated to https://b.test/ — "B"');
  assert.equal(await run({ action: "key", text: "Enter" }), 'Pressed Enter → Navigated to https://b.test/ — "B"');
  assert.equal(watched.length, 3);
  await run({ action: "screenshot" });
  await run({ action: "hover", coordinate: [1, 1] });
  assert.equal(watched.length, 3);
});

test("typing or pasting text without a line break does not wait for a navigation", async () => {
  const { run, watched } = setup({ "0:input.paste": (args) => ({ handled: args.text === "rich" }) }, { suffix: "→ never used" });
  assert.equal(await run({ action: "type", text: "hi" }), 'Typed "hi"');
  assert.equal(await run({ action: "paste", text: "two\nlines" }), "Pasted 9 character(s)");
  assert.equal(await run({ action: "paste", text: "rich" }), "Pasted 4 character(s) through the page's paste handler");
  await assert.rejects(run({ action: "paste" }), /paste: text is required/);
  assert.equal(watched.length, 0);
});

test("a failed action stops watching for navigations", async () => {
  const { run, watched } = setup({ "0:input.click": () => { throw new Error("No element at (1, 1)."); } });
  await assert.rejects(run({ action: "left_click", coordinate: [1, 1] }), /No element/);
  assert.equal(watched[0].stopped, true);
});

test("an aborted wait returns early", async () => {
  const { run } = setup();
  const controller = new AbortController();
  const started = Date.now();
  const waiting = run({ action: "wait", duration: 30 }, controller.signal);
  controller.abort();
  await waiting;
  assert.ok(Date.now() - started < 1000);
});

test("screenshots get image IDs that upload_image sends to the page as files", async () => {
  const { run, upload, calls } = setup({ "0:input.dropFiles": () => ({ text: "Put image.jpg into the file input" }) });
  const [{ text }] = await run({ action: "screenshot" });
  const imageId = /Image ID: (img_\d+)/.exec(text)[1];
  assert.equal(await upload({ imageId, ref: "ref_4" }), "Put image.jpg into the file input");
  assert.deepEqual(calls.at(-1), [0, "input.dropFiles", { ref: "ref_4", files: [{ name: "image.jpg", mimeType: "image/jpeg", base64: "AAAA" }], guard: { host: "a.test", action: "upload_image" } }]);
  await upload({ imageId, coordinate: [5, 6], filename: "shot.jpg" });
  assert.deepEqual([calls.at(-1)[2].x, calls.at(-1)[2].y, calls.at(-1)[2].files[0].name], [10, 12, "shot.jpg"]);
});

test("zoom images default to a .png name, and image IDs belong to their session", async () => {
  const { run, upload, calls } = setup();
  const zoomed = await run({ action: "zoom", region: [0, 0, 10, 10] });
  const imageId = /Image ID: (img_\d+)/.exec(zoomed[0].text)[1];
  await upload({ imageId, ref: "ref_1" });
  assert.equal(calls.at(-1)[2].files[0].name, "image.png");
  await assert.rejects(upload({ imageId, ref: "ref_1" }, "other-session"), /Unknown imageId "img_\d+"/);
  await assert.rejects(upload({ imageId: "img_999", ref: "ref_1" }), /Unknown imageId "img_999"/);
  await assert.rejects(upload({ imageId, ref: "ref_1", coordinate: [1, 1] }), /either ref or coordinate/);
});

function gifSetup({ frames = 2 } = {}) {
  const downloads = [];
  const recorder = {
    started: 0, stopped: 0,
    start() { this.started++; return 0; },
    stop() { this.stopped++; return { frames: Array(frames).fill({}), missed: 1, dropped: 0, lastError: "tab hidden" }; },
    clear: () => frames,
    stateOf: () => ({ frames: Array(frames).fill({}) }),
  };
  const api = {
    tabs: { get: async () => ({ id: 1, url: "https://a.test/" }) },
    downloads: {
      download: async (props) => { downloads.push(props); return 7; },
      search: async () => [{ state: "complete", filename: "/home/u/Downloads/demo.gif" }],
    },
  };
  globalThis.URL.createObjectURL ??= () => "blob:x";
  globalThis.URL.revokeObjectURL ??= () => {};
  const calls = [];
  const content = { call: async (tabId, frameId, op, args) => { calls.push([op, args]); return { text: "Dropped demo.gif on <div>" }; } };
  const capture = { toCss: (tabId, [x, y]) => ({ x, y }) };
  const { gif_creator } = computerTool({ api, content, capture, images: createImageStore(), recorder, render: async () => new Uint8Array(2048) });
  const tab = { id: 1, url: "https://a.test/", windowId: 3 };
  return { run: (args) => gif_creator.run({ tab, args, sessionId: "s1" }), downloads, calls, recorder };
}

test("gif_creator starts, stops with notes, clears and exports to downloads or a drop target", async () => {
  const { run, downloads, calls } = gifSetup();
  assert.match(await run({ action: "start_recording" }), /^Recording started\. Take a screenshot now/);
  assert.equal(await run({ action: "stop_recording" }), "Recording stopped with 2 frame(s) (1 frame(s) could not be captured: tab hidden).");
  assert.equal(await run({ action: "export", download: true, filename: "demo.gif" }), "Saved demo.gif (2 frame(s), 2 KB) to /home/u/Downloads/demo.gif");
  assert.deepEqual([downloads[0].filename, downloads[0].saveAs], ["demo.gif", false]);
  assert.equal(await run({ action: "export", coordinate: [5, 6], filename: "demo.gif" }), "Dropped demo.gif on <div> (2 frame(s), 2 KB)");
  assert.deepEqual([calls[0][0], calls[0][1].x, calls[0][1].files[0].mimeType], ["input.dropFiles", 5, "image/gif"]);
  await assert.rejects(run({ action: "export" }), /needs download: true, or a coordinate/);
  assert.equal(await run({ action: "clear" }), "Discarded 2 frame(s)");
  await assert.rejects(run({ action: "pause" }), /action must be/);
});

test("gif_creator export without frames says how to record", async () => {
  const { run } = gifSetup({ frames: 0 });
  await assert.rejects(run({ action: "export", download: true }), /no frames recorded yet/);
});
