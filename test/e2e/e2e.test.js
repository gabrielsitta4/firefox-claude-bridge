import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STOPPED_MESSAGE } from "../../extension/background/control.js";
import { imagesOf, startHarness, textOf } from "./harness.js";

let h;
before(async () => { h = await startHarness(); }, { timeout: 180_000 });
after(async () => { await h?.close(); }, { timeout: 60_000 });

async function openTab(path, origin = h.fixtures.a) {
  const created = textOf(await h.call("tabs_create_mcp"));
  const tabId = Number(/Created tab (\d+)/.exec(created)[1]);
  const nav = await h.call("navigate", { tabId, url: `${origin}${path}` });
  assert.equal(nav.isError, false, textOf(nav));
  return tabId;
}

async function eventually(check, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await check();
    } catch (err) {
      if (Date.now() > end) throw err;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

describe("tabs and navigation", () => {
  test("tabs_context_mcp asks for createIfEmpty before a window exists", async () => {
    assert.match(textOf(await h.call("tabs_context_mcp")), /createIfEmpty: true/);
  });

  test("tabs_context_mcp with createIfEmpty opens a window holding one tab", async () => {
    const ctx = JSON.parse(textOf(await h.call("tabs_context_mcp", { createIfEmpty: true })));
    assert.equal(ctx.availableTabs.length, 1);
    assert.ok(Number.isInteger(ctx.windowId));
  });

  test("navigate waits for the load and reports URL and title", async () => {
    const tabId = await openTab("/basic.html");
    const r = await h.call("navigate", { tabId, url: `${h.fixtures.a}/basic.html?again` });
    assert.match(textOf(r), /^Navigated to http:\/\/127\.0\.0\.1:\d+\/basic\.html\?again — "Basic page"$/);
  });

  test("navigate back returns to the previous page", async () => {
    const tabId = await openTab("/basic.html?first");
    await h.call("navigate", { tabId, url: `${h.fixtures.a}/basic.html?second` });
    assert.match(textOf(await h.call("navigate", { tabId, url: "back" })), /basic\.html\?first/);
  });

  test("navigate gives a scheme-less local address http", async () => {
    const tabId = await openTab("/basic.html");
    const r = await h.call("navigate", { tabId, url: `${h.fixtures.a.replace("http://", "")}/basic.html?local` });
    assert.match(textOf(r), /^Navigated to http:\/\/127\.0\.0\.1:\d+\/basic\.html\?local — "Basic page"$/);
  });

  test("another session cannot touch this session's tabs", async () => {
    const tabId = await openTab("/basic.html");
    const other = await h.connect();
    const noWindow = await other.call("navigate", { tabId, url: "about:blank" });
    assert.equal(noWindow.isError, true);
    assert.match(textOf(noWindow), /no window yet/);
    await other.call("tabs_context_mcp", { createIfEmpty: true });
    const denied = await other.call("navigate", { tabId, url: "about:blank" });
    assert.equal(denied.isError, true);
    assert.match(textOf(denied), new RegExp(`Tab ${tabId} is not in this session's tab group`));
    await other.close();
  });

  test("a session's tabs close when the session ends", async () => {
    const other = await h.connect();
    const ctx = JSON.parse(textOf(await other.call("tabs_context_mcp", { createIfEmpty: true })));
    await other.call("navigate", { tabId: ctx.availableTabs[0].tabId, url: `${h.fixtures.a}/basic.html?ending-session` });
    assert.ok(await h.bidi.contextOf("/basic.html?ending-session"));
    await other.close();
    const urls = async () => (await h.bidi.send("browsingContext.getTree", {})).contexts.map((c) => c.url);
    const deadline = Date.now() + 10_000;
    while ((await urls()).some((u) => u.includes("ending-session")) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    assert.ok(!(await urls()).some((u) => u.includes("ending-session")), "the ended session's tab is still open");
  });

  test("closed tabs leave the window and can no longer be used", async () => {
    const tabId = await openTab("/basic.html");
    await h.call("tabs_close_mcp", { tabId });
    const ctx = JSON.parse(textOf(await h.call("tabs_context_mcp")));
    assert.ok(!ctx.availableTabs.some((t) => t.tabId === tabId));
    const r = await h.call("navigate", { tabId, url: "about:blank" });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /Valid tab IDs: \d+/);
  });

  test("createIfEmpty opens a tab again after every session tab was closed", async () => {
    await openTab("/basic.html");
    for (const { tabId } of JSON.parse(textOf(await h.call("tabs_context_mcp"))).availableTabs) await h.call("tabs_close_mcp", { tabId });
    assert.deepEqual(JSON.parse(textOf(await h.call("tabs_context_mcp"))).availableTabs, []);
    const ctx = JSON.parse(textOf(await h.call("tabs_context_mcp", { createIfEmpty: true })));
    assert.equal(ctx.availableTabs.length, 1);
    const nav = await h.call("navigate", { tabId: ctx.availableTabs[0].tabId, url: `${h.fixtures.a}/basic.html` });
    assert.equal(nav.isError, false, textOf(nav));
  });

  test("resize_window leaves the user's window alone", async () => {
    const tabId = await openTab("/basic.html");
    const result = await h.call("resize_window", { tabId, width: 1280, height: 900 });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /tabs are in the user's own window/);
  });
});

describe("reading pages", () => {
  test("read_page shows landmarks, refs, options, shadow DOM and redacted secrets", async () => {
    const tabId = await openTab("/tree.html");
    const text = textOf(await h.call("read_page", { tabId }));
    assert.match(text, /link "Home" \[ref_\d+\] href="http:\/\/127\.0\.0\.1:\d+\/basic\.html"/);
    assert.match(text, /textbox "Email" \[ref_\d+\] type="email" placeholder="you@example.com"/);
    assert.match(text, /option "United States" \(selected\) value="us"/);
    assert.match(text, /textbox "Password" \[ref_\d+\] type="password" value="\(sensitive value hidden\)"/);
    assert.doesNotMatch(text, /hunter2/);
    assert.match(text, /button "Shadow action" \[ref_\d+\]/);
    assert.match(text, /\n\nViewport: \d+x\d+$/);
  });

  test("read_page shows expanded, selected and pressed states", async () => {
    const tabId = await openTab("/tree.html");
    const text = textOf(await h.call("read_page", { tabId }));
    assert.match(text, /button "Menu" \[ref_\d+\] \(collapsed\)/);
    assert.match(text, /tab "Overview" \[ref_\d+\] \(selected\)/);
    assert.match(text, /button "Bold" \[ref_\d+\] \(pressed\)/);
    assert.match(text, /button "More options" \[ref_\d+\] \(collapsed\)/);
  });

  test("refs are stable between calls", async () => {
    const tabId = await openTab("/tree.html");
    const ref = (text) => /button "Subscribe" \[(ref_\d+)\]/.exec(text)[1];
    const first = ref(textOf(await h.call("read_page", { tabId })));
    const second = ref(textOf(await h.call("read_page", { tabId, filter: "interactive" })));
    assert.equal(first, second);
  });

  test("the interactive filter drops off-screen and non-interactive elements", async () => {
    const tabId = await openTab("/tree.html");
    const text = textOf(await h.call("read_page", { tabId, filter: "interactive" }));
    assert.match(text, /Subscribe/);
    assert.doesNotMatch(text, /Far below|Welcome/);
  });

  test("ref_id focuses on one subtree and max_chars truncates", async () => {
    const tabId = await openTab("/tree.html");
    const full = textOf(await h.call("read_page", { tabId }));
    const navRef = /navigation \[(ref_\d+)\]/.exec(full)[1];
    const nav = textOf(await h.call("read_page", { tabId, ref_id: navRef }));
    assert.match(nav, /About us/);
    assert.doesNotMatch(nav, /Subscribe/);
    assert.match(textOf(await h.call("read_page", { tabId, max_chars: 200 })), /\[output truncated at \d+ of \d+ characters/);
  });

  test("same-origin and cross-origin iframe contents are included", async () => {
    const tabId = await openTab(`/frames.html?b=${encodeURIComponent(h.fixtures.b)}`);
    const text = textOf(await h.call("read_page", { tabId }));
    assert.match(text, /button "Same-origin button" \[ref_\d+\]/);
    assert.match(text, /iframe "Cross-origin frame" \[ref_\d+\] \[frame \d+\]/);
    assert.match(text, /button "Frame button" \[f\d+_ref_\d+\]/);
  });

  test("find ranks the best keyword match first", async () => {
    const tabId = await openTab("/tree.html");
    const text = textOf(await h.call("find", { tabId, query: "subscribe button" }));
    assert.match(text, /^Found \d+ element\(s\) matching "subscribe button", best first:\n\n- ref_\d+: button "Subscribe"/);
  });
});

describe("forms and page text", () => {
  const refFor = (tree, role, name) => new RegExp(`${role} "${name}" \\[(ref_\\d+)\\]`).exec(tree)[1];
  let tabId;
  let tree;
  const log = async () => textOf(await h.call("get_page_text", { tabId }));

  before(async () => {
    tabId = await openTab("/forms.html");
    tree = textOf(await h.call("read_page", { tabId }));
  });

  test("form_input updates a React-style controlled input", async () => {
    assert.equal(textOf(await h.call("form_input", { tabId, ref: refFor(tree, "textbox", "Name"), value: "Ada" })), 'Set text value to "Ada" (previous: "old")');
    assert.match(await log(), /name changed to Ada/);
  });

  test("form_input handles select, checkbox, radio, number, date, textarea and contenteditable", async () => {
    const set = (role, name, value) => h.call("form_input", { tabId, ref: refFor(tree, role, name), value });
    await set("combobox", "Country", "Korea");
    await set("checkbox", "I agree", true);
    await set("radio", "Large", true);
    await set("spinbutton", "Quantity", 4);
    await set("textbox", "Date", "2026-10-17");
    await set("textbox", "Bio", "Hello");
    await set("generic", "Notes", "Final notes");
    const text = await log();
    for (const line of ["country change kr", "agree change true", "size l", "qty change 4", "when change 2026-10-17", "bio change Hello", "notes input"]) assert.match(text, new RegExp(line));
  });

  test("form_input never echoes password values", async () => {
    assert.equal(textOf(await h.call("form_input", { tabId, ref: refFor(tree, "textbox", "Secret"), value: "s3cret" })), "Set password value to (hidden) (previous: (hidden))");
  });

  test("form_input on a wrapper sets the control inside it", async () => {
    const r = textOf(await h.call("form_input", { tabId, ref: refFor(tree, "group", "Nickname field"), value: "Ada" }));
    assert.match(r, /\(used the <input> inside ref_\d+\)$/);
    assert.match(await log(), /nickname Ada/);
  });

  test("get_page_text prefers the article element", async () => {
    const articleTab = await openTab("/article.html");
    const text = textOf(await h.call("get_page_text", { tabId: articleTab }));
    assert.match(text, /^Title: Article page\nURL: http:\/\/127\.0\.0\.1:\d+\/article\.html\nSource element: <article>\n---\nHeadline/);
    assert.doesNotMatch(text, /Site navigation|Copyright footer/);
  });

  test("get_page_text returns every post of a thread, and one post in full with ref_id", async () => {
    const threadTab = await openTab("/thread.html");
    const text = textOf(await h.call("get_page_text", { tabId: threadTab }));
    assert.match(text, /Source element: <div>\n---\nThread title/);
    for (const part of ["First post, short.", "the word finale.", "Third post."]) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /Site navigation|Copyright footer/);
    const tree = textOf(await h.call("read_page", { tabId: threadTab }));
    assert.doesNotMatch(tree, /finale/);
    const second = [...tree.matchAll(/article \[(ref_\d+)\]/g)][1][1];
    const post = textOf(await h.call("get_page_text", { tabId: threadTab, ref_id: second }));
    assert.match(post, /Source element: <article>\n---\nSecond post, .* the word finale\.$/);
  });
});

describe("computer", () => {
  let tabId;
  let toShot;
  const computer = (args) => h.call("computer", { tabId, ...args });
  const log = async () => textOf(await h.call("get_page_text", { tabId }));
  async function frameMapper(id) {
    const [, w, hgt] = /Screenshot (\d+)x(\d+)/.exec(textOf(await h.call("computer", { tabId: id, action: "screenshot" }))).map(Number);
    const [, vw, vh] = /Viewport: (\d+)x(\d+)$/.exec(textOf(await h.call("read_page", { tabId: id, filter: "interactive" }))).map(Number);
    return (x, y) => [Math.round((x * w) / vw), Math.round((y * hgt) / vh)];
  }

  before(async () => {
    tabId = await openTab("/input.html");
    toShot = await frameMapper(tabId);
  });

  test("screenshot returns a JPEG image block", async () => {
    const result = await computer({ action: "screenshot" });
    assert.match(textOf(result), /^Screenshot \d+x\d+ \(jpeg\)\. Image ID: img_\d+$/);
    assert.equal(imagesOf(result)[0].mimeType, "image/jpeg");
    assert.ok(imagesOf(result)[0].data.length > 1000);
  });

  test("coordinate clicks, double clicks and right clicks reach the element", async () => {
    await computer({ action: "left_click", coordinate: toShot(140, 70) });
    await computer({ action: "double_click", coordinate: toShot(140, 70) });
    await computer({ action: "right_click", coordinate: toShot(140, 70) });
    const text = await log();
    assert.match(text, /clicked big/);
    assert.match(text, /dblclicked big/);
    assert.match(text, /context big/);
  });

  test("hover dispatches mouseover", async () => {
    await computer({ action: "hover", coordinate: toShot(320, 55) });
    assert.match(await log(), /hovered/);
  });

  test("click by ref, typing Unicode and Enter submit the form", async () => {
    const query = /textbox "Query" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    assert.equal(textOf(await computer({ action: "left_click", ref: query })), `Clicked ${query}`);
    await computer({ action: "type", text: "héllo 👋" });
    await computer({ action: "key", text: "Enter" });
    assert.match(await log(), /submitted héllo 👋/);
  });

  test("cmd+a then Backspace clears the field and Tab moves focus on", async () => {
    await computer({ action: "key", text: "cmd+a BackSpace" });
    assert.doesNotMatch(textOf(await h.call("read_page", { tabId })), /textbox "Query" \[ref_\d+\] value=/);
    await computer({ action: "key", text: "Tab" });
    const typed = await computer({ action: "type", text: "x" });
    assert.equal(typed.isError, true);
    assert.match(textOf(typed), /focus is on <button>/);
  });

  test("scroll scrolls the element under the pointer and returns a screenshot", async () => {
    const result = await computer({ action: "scroll", coordinate: toShot(140, 180), scroll_direction: "down", scroll_amount: 2 });
    assert.equal(imagesOf(result).length, 1);
    const report = /button "Report scroll" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    await computer({ action: "left_click", ref: report });
    assert.match(await log(), /scrollTop 200/);
  });

  test("left_click_drag performs HTML5 drag and drop", async () => {
    await computer({ action: "left_click_drag", start_coordinate: toShot(450, 60), coordinate: toShot(500, 160) });
    assert.match(await log(), /dropped payload/);
  });

  test("target=_blank links open in a new tab inside the session's window", async () => {
    const link = /link "Open basic in new tab" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    const opened = Number(/link opened in new tab (\d+)/.exec(textOf(await computer({ action: "left_click", ref: link })))[1]);
    const ctx = JSON.parse(textOf(await h.call("tabs_context_mcp")));
    assert.ok(ctx.availableTabs.some((t) => t.tabId === opened));
  });

  test("zoom returns a PNG and wait pauses", async () => {
    const zoomed = await computer({ action: "zoom", region: [...toShot(40, 40), ...toShot(240, 100)] });
    assert.equal(imagesOf(zoomed)[0].mimeType, "image/png");
    assert.match(textOf(await computer({ action: "wait", duration: 0.5 })), /^Waited 0\.5 second/);
  });

  test("clicks reach cross-origin iframes by ref and by coordinate", async () => {
    const frames = `/frames.html?b=${encodeURIComponent(h.fixtures.b)}`;
    const byRef = await openTab(frames);
    const ref = /button "Frame button" \[(f\d+_ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId: byRef })))[1];
    await h.call("computer", { tabId: byRef, action: "left_click", ref });
    assert.match(textOf(await h.call("read_page", { tabId: byRef })), /frame clicked/);

    const byPoint = await openTab(frames);
    const map = await frameMapper(byPoint);
    await h.call("computer", { tabId: byPoint, action: "left_click", coordinate: map(105, 230) });
    assert.match(textOf(await h.call("read_page", { tabId: byPoint })), /frame clicked/);
  });

  test("paste puts text into a field in one step and hands it to a page's paste handler", async () => {
    const tree = textOf(await h.call("read_page", { tabId }));
    await computer({ action: "left_click", ref: /textbox "Query" \[(ref_\d+)\]/.exec(tree)[1] });
    assert.equal(textOf(await computer({ action: "paste", text: "colado ✓" })), "Pasted 8 character(s)");
    assert.match(textOf(await h.call("read_page", { tabId })), /textbox "Query" \[ref_\d+\] value="colado ✓"/);
    await computer({ action: "left_click", ref: /"Paste box" \[(ref_\d+)\]/.exec(tree)[1] });
    assert.equal(textOf(await computer({ action: "paste", text: "two\nlines" })), "Pasted 9 character(s) through the page's paste handler");
    assert.match(await log(), /pasted two\|lines/);
    const refused = await computer({ action: "key", text: "ctrl+v" });
    assert.equal(refused.isError, true);
    assert.match(textOf(refused), /Use the paste action/);
  });

  test("a full-page screenshot covers the whole document", async () => {
    const tall = await openTab("/tall.html");
    const result = await h.call("computer", { tabId: tall, action: "screenshot", full_page: true });
    const [, pageHeight, width, height] = /^Full page \d+x(\d+) CSS px as (\d+)x(\d+) \(jpeg\)\. For reading only/.exec(textOf(result)).map(Number);
    assert.equal(pageHeight, 3000);
    assert.ok(height <= 1568 && height > width, `${width}x${height}`);
    assert.equal(imagesOf(result)[0].mimeType, "image/jpeg");
  });

  test("screenshot works on a PDF, where no content script runs", async () => {
    const pdf = await openTab("/doc.pdf");
    assert.match(textOf(await h.call("computer", { tabId: pdf, action: "screenshot" })), /^Screenshot \d+x\d+ \(jpeg\)/);
    assert.match(textOf(await h.call("read_page", { tabId: pdf })), /Cannot access this page/);
  });
});

describe("console and network", () => {
  test("console output from page load is captured and filterable", async () => {
    const tabId = await openTab("/console.html");
    await eventually(async () => {
      const all = textOf(await h.call("read_console_messages", { tabId }));
      assert.match(all, /\[LOG\] \(http:[^)]+\) page loaded 42/);
      assert.match(all, /\[LOG\] .*complex/);
      assert.match(all, /\[ERROR\] .*Error: boom on load/);
      assert.match(all, /\[EXCEPTION\] .*async explosion/);
    });
    assert.doesNotMatch(textOf(await h.call("read_console_messages", { tabId, onlyErrors: true })), /page loaded/);
    const filtered = textOf(await h.call("read_console_messages", { tabId, pattern: "boom" }));
    assert.match(filtered, /boom on load/);
    assert.doesNotMatch(filtered, /page loaded/);
  });

  test("console errors include a stack trace", async () => {
    const tabId = await openTab("/console.html");
    await eventually(async () => {
      const text = textOf(await h.call("read_console_messages", { tabId, pattern: "boom on load" }));
      assert.match(text, /Error: boom on load\n {4}\S*@http:\/\/127\.0\.0\.1:\d+\/console\.html:\d+:\d+/);
    });
  });

  test("network requests and later console calls are captured with details", async () => {
    const tabId = await openTab("/console.html");
    const button = /button "Log and fetch" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    await h.call("computer", { tabId, action: "left_click", ref: button });
    await eventually(async () => assert.match(textOf(await h.call("read_network_requests", { tabId, urlPattern: "/api/" })), /url: http:\/\/127\.0\.0\.1:\d+\/api\/ping\n   method: GET\n   statusCode: 200/));
    await eventually(async () => assert.match(textOf(await h.call("read_console_messages", { tabId, pattern: "button warn" })), /\[WARN\] .*button warn \{"n":1\}/));
  });

  test("clear empties the console buffer", async () => {
    const tabId = await openTab("/console.html");
    await eventually(async () => assert.match(textOf(await h.call("read_console_messages", { tabId })), /page loaded/));
    assert.match(textOf(await h.call("read_console_messages", { tabId, clear: true })), /page loaded/);
    assert.match(textOf(await h.call("read_console_messages", { tabId, pattern: "page loaded" })), /No console messages found/);
  });

  test("a tab opened from a session tab has its console and network from the first request", async () => {
    const tabId = await openTab("/input.html");
    await h.call("javascript_tool", { tabId, action: "javascript_exec", text: "document.getElementById('newtab').href = '/console.html'" });
    const link = /link "Open basic in new tab" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    const opened = Number(/new tab (\d+)/.exec(textOf(await h.call("computer", { tabId, action: "left_click", ref: link })))[1]);
    await eventually(async () => {
      assert.match(textOf(await h.call("read_console_messages", { tabId: opened })), /page loaded 42/);
      assert.match(textOf(await h.call("read_network_requests", { tabId: opened, urlPattern: "console.html" })), /statusCode: 200/);
    });
  });
});

describe("javascript_tool", () => {
  const js = (tabId, text) => h.call("javascript_tool", { tabId, action: "javascript_exec", text });

  test("runs in the page's own world and keeps globals between calls", async () => {
    const tabId = await openTab("/script.html");
    assert.equal(textOf(await js(tabId, "typeof window.fixtureWidget.send")), "function");
    assert.equal(textOf(await js(tabId, "window.fixtureWidget.send(3); document.title")), "Page 3");
    assert.equal(textOf(await js(tabId, "window.__kept = 42; 'set'")), "set");
    assert.equal(textOf(await js(tabId, "window.__kept")), "42");
    assert.equal(textOf(await js(tabId, "[...document.querySelectorAll('li.item')].map((li) => li.textContent)")), '["one","two"]');
  });

  test("the word await inside a string keeps the value of the last statement", async () => {
    const tabId = await openTab("/script.html");
    assert.equal(textOf(await js(tabId, 'var s = "await x"; 5')), "5");
  });

  test("awaits promises, accepts top-level await and fetches from the page", async () => {
    const tabId = await openTab("/script.html");
    assert.equal(textOf(await js(tabId, "(async () => (await fetch('/api/ping')).status)()")), "200");
    assert.equal(textOf(await js(tabId, "await (async () => (await fetch('/api/ping')).json())()")), '{"pong":true}');
  });

  test("reports thrown errors and a Content-Security-Policy that blocks eval", async () => {
    const tabId = await openTab("/script.html");
    const thrown = await js(tabId, "missingName + 1");
    assert.equal(thrown.isError, true);
    assert.match(textOf(thrown), /javascript_tool: ReferenceError: missingName is not defined/);
    const locked = await openTab("/csp.html");
    const blocked = await js(locked, "1 + 1");
    assert.equal(blocked.isError, true, textOf(blocked));
    assert.match(textOf(blocked), /^javascript_tool: /);
  });
});

describe("gif_creator", () => {
  const framesIn = (bytes) => {
    let count = 0;
    for (let i = 0; i + 1 < bytes.length; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) count++;
    return count;
  };

  test("records actions and downloads them as an animated GIF", async () => {
    const tabId = await openTab("/input.html");
    assert.match(textOf(await h.call("gif_creator", { tabId, action: "start_recording" })), /^Recording started/);
    await h.call("computer", { tabId, action: "screenshot" });
    await h.call("computer", { tabId, action: "left_click", coordinate: [40, 40] });
    await h.call("navigate", { tabId, url: `${h.fixtures.a}/basic.html` });
    await h.call("read_page", { tabId });
    await h.call("computer", { tabId, action: "screenshot" });
    assert.equal(textOf(await h.call("gif_creator", { tabId, action: "stop_recording" })), "Recording stopped with 4 frame(s).");
    const saved = textOf(await h.call("gif_creator", { tabId, action: "export", download: true, filename: "e2e-recording.gif" }));
    const file = /to (.+e2e-recording\.gif)$/.exec(saved)?.[1];
    assert.ok(file, saved);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.subarray(0, 6).toString("latin1"), "GIF89a");
    assert.equal(framesIn(bytes), 4);
    assert.match(textOf(await h.call("gif_creator", { tabId, action: "clear" })), /^Discarded 4 frame\(s\)$/);
  });

  test("drops the GIF on a page and refuses to export without frames", async () => {
    const tabId = await openTab("/drop.html");
    await h.call("gif_creator", { tabId, action: "start_recording" });
    await h.call("computer", { tabId, action: "screenshot" });
    await h.call("gif_creator", { tabId, action: "stop_recording" });
    assert.match(textOf(await h.call("gif_creator", { tabId, action: "export", coordinate: [200, 150], filename: "demo.gif", options: { showWatermark: false, quality: 20 } })), /^Dropped demo\.gif on <div> \(1 frame\(s\), \d+ KB\)$/);
    assert.match(textOf(await h.call("get_page_text", { tabId })), /dropped demo\.gif \d+ image\/gif/);
    await h.call("gif_creator", { tabId, action: "clear" });
    const empty = await h.call("gif_creator", { tabId, action: "export", download: true });
    assert.equal(empty.isError, true);
  });
});

describe("browser selection", () => {
  test("lists the connected Firefox, selects it by ID and reports when there is nothing to switch to", async () => {
    const browsers = JSON.parse(textOf(await h.call("list_connected_browsers")));
    const browser = browsers.find((b) => b.browserId === h.testBrowserId);
    assert.equal(browser.name, "Firefox");
    assert.equal(browser.current, true);
    assert.match(browser.browserId, /^[0-9a-f-]{36}$/);
    if (browsers.length === 1) assert.match(textOf(await h.call("switch_browser")), /^Only one browser is connected: Firefox /);
    assert.match(textOf(await h.call("select_browser", { browserId: browser.browserId })), /^This session already uses Firefox /);
    assert.match(textOf(await h.call("tabs_context_mcp", { createIfEmpty: true })), /availableTabs/);
    const missing = await h.call("select_browser", { browserId: "nope" });
    assert.equal(missing.isError, true);
  });
});

describe("file_upload and browser_batch", () => {
  test("file_upload puts local files into a file input", async () => {
    const tabId = await openTab("/upload.html");
    const ref = /button "Attachment" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    const sample = fileURLToPath(new URL("./pages/upload-sample.txt", import.meta.url));
    assert.match(textOf(await h.call("file_upload", { tabId, ref, paths: [sample] })), /^Uploaded 1 file\(s\) to ref_\d+: upload-sample\.txt$/);
    assert.match(textOf(await h.call("get_page_text", { tabId })), /upload-sample\.txt 13 text\/plain/);
  });

  test("file_upload carries a 14 MB file byte for byte", async () => {
    const tabId = await openTab("/upload.html");
    const ref = /button "Attachment" \[(ref_\d+)\]/.exec(textOf(await h.call("read_page", { tabId })))[1];
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cfb-e2e-")), "mod.zip");
    const bytes = randomBytes(14 * 1024 * 1024);
    fs.writeFileSync(file, bytes);
    assert.match(textOf(await h.call("file_upload", { tabId, ref, paths: [file] })), /^Uploaded 1 file\(s\) to ref_\d+: mod\.zip$/);
    const digest = "(async () => { const f = document.querySelector('input[type=file]').files[0]; const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer()); return f.size + ' ' + [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''); })()";
    const page = textOf(await h.call("javascript_tool", { tabId, action: "javascript_exec", text: digest }));
    assert.equal(page, `${bytes.length} ${createHash("sha256").update(bytes).digest("hex")}`);
  });

  test("upload_image puts a screenshot into a file input and drops it on a drop zone", async () => {
    const tabId = await openTab("/drop.html");
    const shot = textOf(await h.call("computer", { tabId, action: "screenshot" }));
    assert.match(shot, /Image ID: img_\d+/);
    const imageId = /Image ID: (img_\d+)/.exec(shot)[1];
    const page = textOf(await h.call("read_page", { tabId }));
    assert.match(page, /button "Attachment" \[ref_\d+\]/);
    const input = /button "Attachment" \[(ref_\d+)\]/.exec(page)[1];
    assert.equal(textOf(await h.call("upload_image", { tabId, imageId, ref: input })), "Put image.jpg into the file input");
    assert.match(textOf(await h.call("upload_image", { tabId, imageId, coordinate: [200, 150], filename: "shot.jpg" })), /^Dropped shot\.jpg on <div>$/);
    const zone = /region "Drop zone" \[(ref_\d+)\]/.exec(page)[1];
    assert.match(textOf(await h.call("upload_image", { tabId, imageId, ref: zone, filename: "again.jpg" })), /^Dropped again\.jpg on <div>$/);
    const log = textOf(await h.call("get_page_text", { tabId }));
    assert.match(log, /input image\.jpg \d+ image\/jpeg/);
    assert.match(log, /dropped shot\.jpg \d+ image\/jpeg/);
    assert.match(log, /dropped again\.jpg \d+ image\/jpeg/);
  });

  test("browser_batch runs steps in order and stops at the first error", async () => {
    const tabId = await openTab("/input.html");
    const result = await h.call("browser_batch", {
      actions: [
        { name: "computer", input: { tabId, action: "screenshot", scale: 0.5 } },
        { name: "navigate", input: { tabId, url: `${h.fixtures.a}/basic.html` } },
        { name: "computer", input: { tabId, action: "left_click", ref: "ref_999999" } },
        { name: "get_page_text", input: { tabId } },
      ],
    });
    assert.equal(result.isError, true);
    const text = textOf(result);
    assert.match(text, /\[0:computer\] Screenshot \d+x\d+ \(jpeg\), scaled/);
    assert.match(text, /\[1:navigate\] Navigated to/);
    assert.match(text, /\[2:computer\] Element ref_999999 not found/);
    assert.doesNotMatch(text, /\[3:/);
    assert.equal(imagesOf(result).length, 1);
  });
});

describe("session window", () => {
  let tabId;
  const log = async () => textOf(await h.call("read_console_messages", { tabId }));

  before(async () => {
    tabId = await openTab("/session.html");
  });

  test("the session works in a background tab of the user's window without switching the user's tab", async () => {
    await eventually(async () => assert.match(await log(), /visibility hidden/));
    assert.doesNotMatch(await log(), /visibility visible/);
  });

  test("confirm and prompt are answered automatically and reported", async () => {
    const confirmed = textOf(await h.call("find", { tabId, query: "Confirm button" }));
    const ref = /- (ref_\d+):/.exec(confirmed)[1];
    const r = textOf(await h.call("computer", { tabId, action: "left_click", ref }));
    assert.match(r, /Dialog: confirm\("Delete this item\?"\) → OK/);
    await eventually(async () => assert.match(await log(), /confirm returned true/));
    const promptRef = /- (ref_\d+):/.exec(textOf(await h.call("find", { tabId, query: "Prompt button" })))[1];
    assert.match(textOf(await h.call("computer", { tabId, action: "left_click", ref: promptRef })), /Dialog: prompt\("Name\?"\) → "Ada"/);
  });

  test("page beforeunload handlers are suppressed in session tabs", async () => {
    const ref = /- (ref_\d+):/.exec(textOf(await h.call("find", { tabId, query: "Fire beforeunload button" })))[1];
    await h.call("computer", { tabId, action: "left_click", ref });
    const text = await eventually(async () => {
      const current = await log();
      assert.match(current, /fired beforeunload/);
      return current;
    });
    assert.doesNotMatch(text, /page beforeunload ran/);
  });

  test("Claude's click at the Stop pill's position reaches the page beneath", async () => {
    const probe = /- (ref_\d+):/.exec(textOf(await h.call("find", { tabId, query: "Probe pill button" })))[1];
    await h.call("computer", { tabId, action: "left_click", ref: probe });
    await eventually(async () => assert.match(await log(), /at the pill: firefox-claude-bridge-indicator/));
    const shot = textOf(await h.call("computer", { tabId, action: "screenshot" }));
    const [, w, hgt] = /Screenshot (\d+)x(\d+)/.exec(shot).map(Number);
    await h.call("computer", { tabId, action: "left_click", coordinate: [Math.round(w / 2), hgt - 20] });
    await eventually(async () => assert.match(await log(), /bottom clicked/));
  });

  test("stringified arguments are accepted", async () => {
    const r = await h.call("computer", { tabId: String(tabId), action: "screenshot", scale: "0.5" });
    assert.equal(r.isError, false, textOf(r));
  });

  async function clickDownload(query, file) {
    const ref = /- (ref_\d+):/.exec(textOf(await h.call("find", { tabId, query })))[1];
    const started = Date.now();
    const r = await h.call("computer", { tabId, action: "left_click", ref });
    assert.equal(r.isError, false, textOf(r));
    assert.doesNotMatch(textOf(r), /Still loading/);
    assert.ok(Date.now() - started < 5000, `the click took ${Date.now() - started} ms`);
    await eventually(() => assert.ok(fs.existsSync(path.join(h.downloads, file))));
  }

  test("a click on a download link saves the file without waiting for a page load", async () => {
    await clickDownload("Download sample link", "sample.txt");
  });

  test("a click on a link answered with an attachment saves the file without waiting for a page load", async () => {
    await clickDownload("Export CSV link", "export.csv");
  });

  test("pushState and form submissions are reported after the click", async () => {
    const pushRef = /- (ref_\d+):/.exec(textOf(await h.call("find", { tabId, query: "Push state button" })))[1];
    assert.match(textOf(await h.call("computer", { tabId, action: "left_click", ref: pushRef })), /→ URL changed to http:\/\/127\.0\.0\.1:\d+\/session\.html\?pushed/);
    const goRef = /- (ref_\d+):/.exec(textOf(await h.call("find", { tabId, query: "Go to basic button" })))[1];
    assert.match(textOf(await h.call("computer", { tabId, action: "left_click", ref: goRef })), /→ Navigated to http:\/\/127\.0\.0\.1:\d+\/basic\.html\?? — "Basic page"/);
  });
});

describe("trusted input through WebDriver BiDi", () => {
  test("a real click on Stop rejects a running wait and Resume lets calls through", async () => {
    const tabId = await openTab("/session.html?real-click");
    const context = await h.bidi.contextOf("/session.html?real-click");
    const pillButton = (label) => eventually(async () => {
      const button = await h.bidi.locate(context, "button", await h.bidi.shadowRootOf(context, "firefox-claude-bridge-indicator"));
      const [x, y, text] = await h.bidi.centerOf(context, button);
      assert.equal(text, label);
      assert.ok(x > 0 && y > 0, "the pill is not showing");
      return [x, y];
    });

    const stop = await pillButton("Stop");
    const waiting = h.call("computer", { tabId, action: "wait", duration: 30 });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const pressed = Date.now();
    await h.bidi.click(context, ...stop);
    const stopped = await waiting;
    assert.equal(stopped.isError, true);
    assert.ok(textOf(stopped).startsWith(STOPPED_MESSAGE), textOf(stopped));
    assert.ok(Date.now() - pressed < 5000, `the wait ended ${Date.now() - pressed} ms after Stop`);
    const refused = await h.call("computer", { tabId, action: "screenshot" });
    assert.equal(refused.isError, true);
    assert.ok(textOf(refused).startsWith(STOPPED_MESSAGE), textOf(refused));

    await h.bidi.click(context, ...(await pillButton("Resume")));
    await eventually(async () => {
      const resumed = await h.call("computer", { tabId, action: "screenshot" });
      assert.equal(resumed.isError, false, textOf(resumed));
    });
    await pillButton("Stop");
  });

  test("dialogs in a window outside the session stay native", async () => {
    await h.bidi.send("session.subscribe", { events: ["browsingContext.userPromptOpened"] });
    const { context } = await h.bidi.send("browsingContext.create", { type: "window" });
    try {
      await h.bidi.send("browsingContext.navigate", { context, url: `${h.fixtures.a}/dialog.html`, wait: "complete" });
      const [x, y] = await h.bidi.centerOf(context, await h.bidi.locate(context, "#ask"));
      const opened = h.bidi.nextEvent("browsingContext.userPromptOpened", (prompt) => prompt.context === context);
      const clicking = h.bidi.click(context, x, y);
      const prompt = await opened;
      assert.deepEqual([prompt.type, prompt.message], ["confirm", "Native?"]);
      await h.bidi.send("browsingContext.handleUserPrompt", { context, accept: false });
      await clicking;
      assert.equal(await h.bidi.evaluate(context, "document.title"), "confirm returned false");
    } finally {
      await h.bidi.send("browsingContext.close", { context }).catch(() => {});
    }
  });
});
