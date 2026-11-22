export const RESULT_LIMIT = 100_000;
export const SCRIPT_RUN_MS = 110_000;

function withinLimit(promise, timeoutMs) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`javascript_tool: the script did not finish within ${timeoutMs / 1000} s. It may still be running in the page; keep its result in a global and read it in a later call.`)), timeoutMs);
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

export function scriptTools({ api, timeoutMs = SCRIPT_RUN_MS }) {
  return {
    javascript_tool: {
      tabScoped: true,
      async run({ tab, args }) {
        if (args.action !== undefined && args.action !== "javascript_exec") throw new Error('javascript_tool: action must be "javascript_exec"');
        if (typeof args.text !== "string" || !args.text.trim()) throw new Error("javascript_tool: text is required");
        const [injection] = await withinLimit(api.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, world: "MAIN", func: evaluateInPage, args: [args.text] }), timeoutMs);
        const outcome = injection?.result;
        if (!outcome) throw new Error(`javascript_tool: ${injection?.error?.message ?? "the page returned no result"}`);
        if (outcome.error !== undefined) throw new Error(`javascript_tool: ${outcome.error}`);
        if (outcome.value.length <= RESULT_LIMIT) return outcome.value;
        return `${outcome.value.slice(0, RESULT_LIMIT)}\n[Result truncated at ${RESULT_LIMIT} of ${outcome.value.length} characters]`;
      },
    },
  };
}

export async function evaluateInPage(code) {
  const show = (value) => {
    if (value === undefined) return "undefined";
    if (typeof value === "string") return value;
    if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") return String(value);
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const globalEval = (source) => (0, eval)(source);
  const outsideQuotesAndComments = code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, " ");
  const start = () => {
    if (/\bawait\b/.test(outsideQuotesAndComments)) {
      const expression = code.replace(/[\s;]+$/, "");
      for (const source of [`(async () => (${expression}\n))()`, `(async () => {${code}\n})()`]) {
        try {
          return globalEval(source);
        } catch (err) {
          if (!(err instanceof SyntaxError)) throw err;
        }
      }
    }
    return globalEval(code);
  };
  try {
    const value = start();
    return { value: show(await value) };
  } catch (err) {
    return { error: err instanceof Error ? `${err.name}: ${err.message}` : show(err) };
  }
}
