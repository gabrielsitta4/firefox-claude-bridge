import test from "node:test";
import assert from "node:assert/strict";
import { RESULT_LIMIT, SCRIPT_RUN_MS, evaluateInPage, scriptTools } from "../../extension/background/tools/script.js";

test("the last expression comes back as a string, other values as JSON", async () => {
  assert.deepEqual(await evaluateInPage("'a' + 'b'"), { value: "ab" });
  assert.deepEqual(await evaluateInPage("({ n: 1, list: [2, 3] })"), { value: '{"n":1,"list":[2,3]}' });
  assert.deepEqual(await evaluateInPage("undefined"), { value: "undefined" });
  assert.deepEqual(await evaluateInPage("10n"), { value: "10" });
});

test("a returned promise is awaited", async () => {
  assert.deepEqual(await evaluateInPage("(async () => { await new Promise((r) => setTimeout(r, 5)); return 42; })()"), { value: "42" });
});

test("top-level await gives the value of a single expression, and undefined for statements", async () => {
  assert.deepEqual(await evaluateInPage("await (async () => 7)()"), { value: "7" });
  assert.deepEqual(await evaluateInPage("await Promise.resolve(8);\n"), { value: "8" });
  assert.deepEqual(await evaluateInPage("const x = await Promise.resolve(9); globalThis.__scriptTest = x;"), { value: "undefined" });
  assert.equal(globalThis.__scriptTest, 9);
  delete globalThis.__scriptTest;
});

test("globals set in one call are there in the next", async () => {
  await evaluateInPage("globalThis.__kept = 42; 'set'");
  assert.deepEqual(await evaluateInPage("__kept"), { value: "42" });
  delete globalThis.__kept;
});

test("thrown errors, rejections and syntax errors are reported, not thrown", async () => {
  assert.deepEqual(await evaluateInPage("throw new TypeError('bad')"), { error: "TypeError: bad" });
  assert.deepEqual(await evaluateInPage("Promise.reject(new Error('no'))"), { error: "Error: no" });
  assert.match((await evaluateInPage("this is not js")).error, /^SyntaxError: /);
  assert.deepEqual(await evaluateInPage("throw 'plain'"), { error: "plain" });
});

test("values that JSON cannot hold fall back to String", async () => {
  assert.deepEqual(await evaluateInPage("const loop = {}; loop.self = loop; loop"), { value: "[object Object]" });
});

function fakeApi(result) {
  const calls = [];
  return { calls, scripting: { async executeScript(details) { calls.push(details); return [result]; } } };
}

test("the tool runs the code in the top frame of the page's own world", async () => {
  const api = fakeApi({ result: { value: "ok" } });
  const text = await scriptTools({ api }).javascript_tool.run({ tab: { id: 4 }, args: { action: "javascript_exec", text: "1" } });
  assert.equal(text, "ok");
  assert.deepEqual(api.calls[0].target, { tabId: 4, frameIds: [0] });
  assert.equal(api.calls[0].world, "MAIN");
  assert.deepEqual(api.calls[0].args, ["1"]);
});

test("the tool rejects a wrong action or empty code, and turns page errors into tool errors", async () => {
  const run = (args, result = { result: { value: "x" } }) => scriptTools({ api: fakeApi(result) }).javascript_tool.run({ tab: { id: 1 }, args });
  await assert.rejects(run({ action: "eval", text: "1" }), /action must be "javascript_exec"/);
  await assert.rejects(run({ action: "javascript_exec", text: "  " }), /text is required/);
  await assert.rejects(run({ action: "javascript_exec", text: "1" }, { result: { error: "ReferenceError: y is not defined" } }), /^Error: javascript_tool: ReferenceError: y is not defined$/);
  await assert.rejects(run({ action: "javascript_exec", text: "1" }, { error: { message: "Missing host permission" } }), /javascript_tool: Missing host permission/);
});

test("long results are cut with a note", async () => {
  const api = fakeApi({ result: { value: "a".repeat(RESULT_LIMIT + 5) } });
  const text = await scriptTools({ api }).javascript_tool.run({ tab: { id: 1 }, args: { text: "x" } });
  assert.equal(text.length, RESULT_LIMIT + `\n[Result truncated at ${RESULT_LIMIT} of ${RESULT_LIMIT + 5} characters]`.length);
  assert.match(text, /\[Result truncated at 100000 of 100005 characters\]$/);
});

test("the word await inside quotes or comments keeps the value of the last statement", async () => {
  assert.deepEqual(await evaluateInPage('var s = "await x"; 5'), { value: "5" });
  assert.deepEqual(await evaluateInPage("var t = 'await'; t.length"), { value: "5" });
  assert.deepEqual(await evaluateInPage("// await later\nvar u = 2; u * 3"), { value: "6" });
  assert.deepEqual(await evaluateInPage("/* await */ var v = 4; v + 1"), { value: "5" });
  assert.deepEqual(await evaluateInPage("var w = 'it\\'s'; var x = 'await'; x.length"), { value: "5" });
  assert.deepEqual(await evaluateInPage("`${await Promise.resolve('t')}`"), { value: "t" });
});

test("code with await before a failing part runs only once", async () => {
  globalThis.__runs = 0;
  assert.deepEqual(await evaluateInPage("globalThis.__runs++; await (async () => globalThis.__runs)()"), { value: "undefined" });
  assert.equal(globalThis.__runs, 1);
  delete globalThis.__runs;
});

test("a script that never finishes fails after the time limit", async () => {
  const api = { scripting: { executeScript: () => new Promise(() => {}) } };
  await assert.rejects(scriptTools({ api, timeoutMs: 20 }).javascript_tool.run({ tab: { id: 1 }, args: { text: "new Promise(() => {})" } }), /javascript_tool: the script did not finish within 0\.02 s/);
});

test("the tool description states the extension's time limit, below the host's call timeout", async () => {
  const { TOOL_BY_NAME } = await import("../../host/src/tools.js");
  const { SCRIPT_TIMEOUT_MS } = await import("../../host/src/mcp-server.js");
  assert.match(TOOL_BY_NAME.get("javascript_tool").description, new RegExp(`for up to ${SCRIPT_RUN_MS / 1000} seconds`));
  assert.ok(SCRIPT_RUN_MS < SCRIPT_TIMEOUT_MS);
});
