import test from "node:test";
import assert from "node:assert/strict";
import { MAX_FRAMES, createRecorder, describeAction } from "../../extension/background/recorder.js";
import { LAST_DELAY_MS, MAX_DELAY_MS, MIN_DELAY_MS, frameDelays, samplePixels } from "../../extension/background/gif.js";

function setup({ fail = false } = {}) {
  let clock = 1000;
  const capture = { screenshot: async () => { if (fail) throw new Error("tab hidden"); return { base64: "AA", mimeType: "image/jpeg", width: 6, height: 4, frame: { width: 10, height: 8 } }; } };
  const recorder = createRecorder({ capture, now: () => (clock += 500) });
  const tab = { id: 1 };
  return { recorder, record: (tool, args = {}) => recorder.record({ sessionId: "s", tab, tool, args }) };
}

test("frames are captured only while recording and not for tools that only read", async () => {
  const { recorder, record } = setup();
  await record("computer", { action: "left_click", coordinate: [3, 4] });
  assert.equal(recorder.stateOf("s").frames.length, 0);
  recorder.start("s");
  await record("computer", { action: "left_click", coordinate: [3, 4] });
  await record("read_page");
  await record("navigate", { url: "https://example.com/" });
  recorder.stop("s");
  await record("computer", { action: "screenshot" });
  const frames = recorder.stateOf("s").frames;
  assert.deepEqual(frames.map((f) => f.label), ["left click (3, 4)", "navigate https://example.com/"]);
  assert.deepEqual(frames[0].click, [3, 4]);
  assert.equal(recorder.start("s"), 2);
  assert.equal(recorder.clear("s"), 2);
  assert.equal(recorder.stateOf("s").frames.length, 0);
});

test("failed captures and frames past the limit are counted, not lost silently", async () => {
  const failing = setup({ fail: true });
  failing.recorder.start("s");
  await failing.record("computer", { action: "key", text: "Enter" });
  assert.deepEqual([failing.recorder.stateOf("s").missed, failing.recorder.stateOf("s").lastError], [1, "tab hidden"]);
  const { recorder, record } = setup();
  recorder.start("s");
  for (let i = 0; i < MAX_FRAMES + 2; i++) await record("computer", { action: "wait", duration: 1 });
  assert.equal(recorder.stateOf("s").frames.length, MAX_FRAMES);
  assert.equal(recorder.stateOf("s").dropped, 2);
});

test("actions get short labels and drags keep their path", () => {
  assert.equal(describeAction("computer", { action: "type", text: "x".repeat(60) }).label, `type "${"x".repeat(39)}…"`);
  assert.equal(describeAction("computer", { action: "paste", text: "hello" }).label, 'paste "hello"');
  assert.deepEqual(describeAction("computer", { action: "left_click_drag", start_coordinate: [1, 2], coordinate: [3, 4] }).drag, { from: [1, 2], to: [3, 4] });
  assert.equal(describeAction("computer", { action: "screenshot" }).label, null);
  assert.equal(describeAction("form_input", { ref: "ref_2" }).label, "fill ref_2");
});

test("frame delays follow the time between actions within limits, and quality samples pixels", () => {
  const frames = [{ at: 0 }, { at: 100 }, { at: 1500 }, { at: 9000 }];
  assert.deepEqual(frameDelays(frames), [MIN_DELAY_MS, 1400, MAX_DELAY_MS, LAST_DELAY_MS]);
  const rgba = new Uint8Array([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4]);
  assert.deepEqual([...samplePixels(rgba, 2)], [1, 1, 1, 1, 3, 3, 3, 3]);
  assert.equal(samplePixels(rgba, 1), rgba);
});
