import test from "node:test";
import assert from "node:assert/strict";
import { MAX_IMAGES, createImageStore } from "../../extension/background/images.js";

test("the store keeps the most recent images and forgets the oldest", () => {
  const store = createImageStore();
  const ids = Array.from({ length: MAX_IMAGES + 1 }, (_, i) => store.add("s", { base64: String(i), mimeType: "image/jpeg" }));
  assert.throws(() => store.get("s", ids[0]), /Unknown imageId/);
  assert.equal(store.get("s", ids.at(-1)).base64, String(MAX_IMAGES));
});

test("each session keeps its own most recent images", () => {
  const store = createImageStore();
  const mine = store.add("a", { base64: "mine", mimeType: "image/jpeg" });
  for (let i = 0; i < MAX_IMAGES; i++) store.add("b", { base64: String(i), mimeType: "image/jpeg" });
  assert.equal(store.get("a", mine).base64, "mine");
});

test("clear forgets a session's images and keeps the others", () => {
  const store = createImageStore();
  const a = store.add("a", { base64: "a", mimeType: "image/jpeg" });
  const b = store.add("b", { base64: "b", mimeType: "image/jpeg" });
  store.clear("a");
  assert.throws(() => store.get("a", a), /Unknown imageId/);
  assert.equal(store.get("b", b).base64, "b");
});
