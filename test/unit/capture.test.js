import test from "node:test";
import assert from "node:assert/strict";
import { createCapture } from "../../extension/background/capture.js";

function setup(viewports, sizeWaitMs = 500) {
  const scales = [];
  const api = { tabs: { captureTab: async (_id, { scale }) => { scales.push(scale); return "data:image/jpeg;base64,AAAA"; } } };
  const content = {
    call: async (_tabId, _frame, method) => {
      if (method !== "input.viewport") return undefined;
      return viewports.length > 1 ? viewports.shift() : viewports[0];
    },
  };
  return { capture: createCapture({ api, content, sizeWaitMs }), scales };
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
