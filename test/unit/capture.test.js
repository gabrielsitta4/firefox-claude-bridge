import test from "node:test";
import assert from "node:assert/strict";
import { MAX_PAGE_SIDE, createCapture } from "../../extension/background/capture.js";

function setup(viewports, sizeWaitMs = 500) {
  const scales = [];
  const rects = [];
  const api = { tabs: { captureTab: async (_id, { scale, rect }) => { scales.push(scale); rects.push(rect); return "data:image/jpeg;base64,AAAA"; } } };
  const content = {
    call: async (_tabId, _frame, method) => {
      if (method !== "input.viewport") return undefined;
      return viewports.length > 1 ? viewports.shift() : viewports[0];
    },
  };
  return { capture: createCapture({ api, content, sizeWaitMs }), scales, rects };
}

const zero = { width: 0, height: 0, dpr: 1, scrollX: 0, scrollY: 0 };
const sized = { width: 1280, height: 886, dpr: 1, scrollX: 0, scrollY: 0 };

test("a screenshot waits for a background tab that has no size yet", async () => {
  const { capture, scales } = setup([zero, zero, sized]);
  const shot = await capture.screenshot(1);
  assert.deepEqual([shot.width, shot.height], [1280, 886]);
  assert.deepEqual(scales, [1]);
});

test("a screenshot of a tab that never gets a size fails with a clear message", async () => {
  const { capture, scales } = setup([zero], 50);
  await assert.rejects(capture.screenshot(1), /has no size yet/);
  assert.deepEqual(scales, []);
});

test("a full-page screenshot captures the whole document scaled to fit and leaves click coordinates alone", async () => {
  const { capture, scales, rects } = setup([{ ...sized, pageWidth: 1280, pageHeight: 4000 }]);
  const shot = await capture.fullPage(1);
  assert.deepEqual(shot.page, { width: 1280, height: 4000 });
  assert.equal(shot.cut, false);
  assert.ok(shot.height <= 1568 && shot.width < 1280);
  assert.deepEqual(rects, [{ x: 0, y: 0, width: 1280, height: 4000 }]);
  assert.equal(scales[0], shot.width / 1280);
  assert.deepEqual(capture.toCss(1, [10, 20]), { x: 10, y: 20 });
});

test("a full-page screenshot is at least the viewport and is cut at the size limit", async () => {
  const short = setup([{ ...sized, pageWidth: 1280, pageHeight: 300 }]);
  assert.deepEqual((await short.capture.fullPage(1)).page, { width: 1280, height: 886 });
  const endless = setup([{ ...sized, pageWidth: 1280, pageHeight: 90_000 }]);
  const shot = await endless.capture.fullPage(1);
  assert.deepEqual([shot.page.height, shot.cut], [MAX_PAGE_SIDE, true]);
});

test("a page that takes no content script, such as a PDF or an error page, is captured at the tab's size", async () => {
  const scales = [];
  const api = { tabs: { get: async () => ({ width: 1000, height: 700 }), captureTab: async (_id, { scale }) => { scales.push(scale); return "data:image/png;base64,AAAA"; } } };
  const content = { call: async () => { throw new Error("Cannot access this page (https://a.test/doc.pdf): Firefox does not allow extensions here."); } };
  const capture = createCapture({ api, content, sizeWaitMs: 50 });
  const shot = await capture.screenshot(1);
  assert.deepEqual([shot.width, shot.height], [1000, 700]);
  assert.equal((await capture.zoom(1, [0, 0, 100, 50])).width, 100);
  assert.deepEqual(scales, [1, 1]);
});
