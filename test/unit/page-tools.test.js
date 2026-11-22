import test from "node:test";
import assert from "node:assert/strict";
import { collectTree, pageTools } from "../../extension/background/tools/page.js";

function fakeContent(frames) {
  const calls = [];
  return {
    calls,
    async call(tabId, frameId, op, args) {
      calls.push({ frameId, op, args });
      const frame = frames[frameId];
      if (frame instanceof Error) throw frame;
      return { nodes: frame, truncated: false, viewport: { width: 800, height: 600 } };
    },
  };
}

test("cross-origin frames are spliced in under their iframe with prefixed refs", async () => {
  const content = fakeContent({
    0: [{ level: 0, role: "main", ref: "ref_1" }, { level: 1, role: "iframe", ref: "ref_2", frame: 7 }, { level: 1, role: "button", name: "After", ref: "ref_3" }],
    7: [{ level: 0, role: "button", name: "Inside", ref: "f7_ref_1" }],
  });
  const { nodes } = await collectTree(content, 1, { filter: "all", depth: 15, refId: null });
  assert.deepEqual(nodes.map((n) => [n.level, n.name ?? n.role]), [[0, "main"], [1, "iframe"], [2, "Inside"], [1, "After"]]);
  assert.deepEqual(content.calls.map((c) => [c.frameId, c.args.framePrefix]), [[0, ""], [7, "f7_"]]);
});

test("frame failures become a note instead of failing the whole read", async () => {
  const content = fakeContent({ 0: [{ level: 0, role: "iframe", ref: "ref_1", frame: 9 }], 9: new Error("Cannot access this page") });
  const text = await pageTools({ content }).read_page.run({ tab: { id: 1 }, args: {} });
  assert.match(text, /^iframe \[ref_1\] \[frame 9\]\n note "frame contents unavailable: Cannot access this page"\n\nViewport: 800x600$/);
});

test("a frame-prefixed ref_id is read from that frame", async () => {
  const content = fakeContent({ 7: [{ level: 0, role: "form", ref: "f7_ref_4" }] });
  await pageTools({ content }).read_page.run({ tab: { id: 1 }, args: { ref_id: "f7_ref_4" } });
  assert.deepEqual(content.calls[0], { frameId: 7, op: "tree.build", args: { filter: "all", depth: 15, refId: "f7_ref_4", framePrefix: "f7_" } });
});

test("find says so when the page had more elements than it could search", async () => {
  const nodes = [{ level: 0, role: "button", name: "Save", ref: "ref_1", interactive: true }];
  const content = { call: async () => ({ nodes, truncated: true, viewport: { width: 800, height: 600 } }) };
  const found = await pageTools({ content }).find.run({ tab: { id: 1 }, args: { query: "save" } });
  assert.match(found, /^Found 1 element\(s\) matching "save", best first:\n\n- ref_1: button "Save"\n\[the page has more elements than find can search/);
  const missed = await pageTools({ content }).find.run({ tab: { id: 1 }, args: { query: "zebra" } });
  assert.match(missed, /^No elements matched "zebra".*\n\[the page has more elements than find can search/);
  const whole = { call: async () => ({ nodes, truncated: false, viewport: { width: 800, height: 600 } }) };
  assert.doesNotMatch(await pageTools({ content: whole }).find.run({ tab: { id: 1 }, args: { query: "save" } }), /more elements/);
});

test("get_page_text reads the whole page from the top frame, or one element from the frame its ref names", async () => {
  const calls = [];
  const content = { call: async (tabId, frameId, op, args) => {
    calls.push({ frameId, op, args });
    return { title: "T", url: "https://a.test/", tag: args.ref ? "p" : "main", text: args.ref ? "Short" : "The whole page text" };
  } };
  const tool = pageTools({ content }).get_page_text;
  assert.equal(await tool.run({ tab: { id: 1 }, args: {} }), "Title: T\nURL: https://a.test/\nSource element: <main>\n---\nThe whole page text");
  assert.equal(await tool.run({ tab: { id: 1 }, args: { ref_id: "f7_ref_4" } }), "Title: T\nURL: https://a.test/\nSource element: <p>\n---\nShort");
  assert.deepEqual(calls, [{ frameId: 0, op: "text.pageText", args: { ref: null } }, { frameId: 7, op: "text.pageText", args: { ref: "f7_ref_4" } }]);
  const empty = { call: async () => ({ title: "T", url: "u", tag: "body", text: "" }) };
  assert.match(await pageTools({ content: empty }).get_page_text.run({ tab: { id: 1 }, args: {} }), /^No text content found/);
});
