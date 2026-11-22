export const MAX_UPLOAD_MB = 40;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const tabId = { type: "integer", description: "ID of a tab in this session's tab group or window (see tabs_context_mcp)." };
const point = (description) => ({ type: "array", items: { type: "number" }, minItems: 2, maxItems: 2, description });

export const TOOLS = [
  {
    name: "tabs_context_mcp",
    description: "List the tabs this session may use. Call this first in every conversation to learn which tab IDs you may use. Each Claude Code session gets its own tab group in the user's Firefox window (or its own window, if the add-on is set to that), and other tabs cannot be controlled. The session's tabs close when the session ends. Pass createIfEmpty: true to start the session (with one blank tab) when it has no tabs yet. Later results end with a \"Tabs changed\" line when the session's tabs open or close.",
    inputSchema: { type: "object", properties: { createIfEmpty: { type: "boolean", description: "Start the session with one blank tab if it has none yet." } } },
  },
  {
    name: "tabs_create_mcp",
    description: "Open a new blank tab in this session's tab group or window and return its tab ID.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "tabs_close_mcp",
    description: "Close a tab of this session.",
    inputSchema: { type: "object", properties: { tabId }, required: ["tabId"] },
  },
  {
    name: "navigate",
    description: 'Load a URL in a tab, or go "back" / "forward" in its history. Waits up to 15 seconds for the page to finish loading and returns the final URL and title. URLs without a scheme get https://, or http:// for localhost and private network addresses.',
    inputSchema: { type: "object", properties: { url: { type: "string", description: 'URL to load, or "back" / "forward".' }, tabId }, required: ["url", "tabId"] },
  },
  {
    name: "computer",
    description: [
      "Use the mouse and keyboard in a tab and take screenshots. Input is synthesized inside the page (Firefox gives extensions no OS-level input): CSS :hover styles do not apply, native <select> popups and file pickers cannot be opened (use form_input / file_upload), and a page that ignores script-generated events will not react.",
      "* Take a screenshot before clicking by coordinate; coordinates are pixels in the most recent screenshot of that tab.",
      "* Prefer ref targets from read_page or find over coordinates when you have them.",
      "* Click the center of elements.",
      "* Clicks, key, and type whose text has a line break (it presses Enter) wait up to 0.5 s for a navigation to start and then up to 10 s for it to finish, and report where the page went.",
      "* In this session's tabs, alert() is dismissed, confirm() answers OK and prompt() returns its default text; the result shows each dialog and the answer given.",
      '* key takes space-separated keys or chords, e.g. "Enter", "Tab", "shift+Tab", "cmd+a", "Page_Down". Use "cmd" on macOS.',
      "* The system clipboard cannot be read, so ctrl+v does nothing: use paste with the text.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["left_click", "right_click", "double_click", "triple_click", "type", "paste", "key", "screenshot", "wait", "scroll", "scroll_to", "hover", "left_click_drag", "zoom"],
          description: [
            "left_click / right_click / double_click / triple_click: click at coordinate or ref.",
            "type: type text into the focused element.",
            "paste: put text into the focused element in one step, as a paste event the page can handle; quicker than type for long text and does not touch the system clipboard.",
            "key: press keys or chords given in text.",
            "screenshot: capture the visible part of the page, or the whole page with full_page.",
            "wait: pause for duration seconds.",
            "scroll: scroll at coordinate (or ref) in scroll_direction by scroll_amount ticks; returns a screenshot.",
            "scroll_to: scroll the element with ref into view.",
            "hover: move the pointer to coordinate or ref without clicking.",
            "left_click_drag: drag from start_coordinate to coordinate.",
            "zoom: capture region at higher resolution for close inspection.",
          ].join("\n"),
        },
        coordinate: point("[x, y] in screenshot pixels: the click, hover or scroll target, or the end point of left_click_drag."),
        start_coordinate: point("[x, y] start point for left_click_drag."),
        ref: { type: "string", description: 'Element ref from read_page or find (e.g. "ref_12"). Alternative to coordinate for clicks, hover and scroll; required for scroll_to.' },
        text: { type: "string", description: "Text to type (type), text to paste (paste) or keys to press (key)." },
        modifiers: { type: "string", description: 'Modifier keys held during a click, joined with "+": ctrl, shift, alt, cmd.' },
        scroll_direction: { type: "string", enum: ["up", "down", "left", "right"] },
        scroll_amount: { type: "integer", minimum: 1, maximum: 10, description: "Scroll wheel ticks of 100 px. Default 3." },
        duration: { type: "number", minimum: 0, maximum: 30, description: "Seconds to wait (wait action), up to 30." },
        region: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4, description: "[x0, y0, x1, y1] in screenshot pixels (zoom action)." },
        repeat: { type: "integer", minimum: 1, maximum: 100, description: "Repeat the key sequence this many times (key action). Default 1." },
        full_page: { type: "boolean", description: "screenshot: capture the whole page from top to bottom, scaled down to fit one image, for an overview. Clicks keep using the last normal screenshot." },
        scale: { type: "number", minimum: 0.1, maximum: 1, description: "Shrink the returned screenshot or zoom image by this factor to save tokens. Coordinates always refer to the full-size frame reported with the image." },
        tabId,
      },
      required: ["action", "tabId"],
    },
  },
  {
    name: "read_page",
    description: 'Return an accessibility-tree outline of the page. Each element gets a stable ref (e.g. ref_12) usable with computer, form_input and file_upload. filter "interactive" lists only visible on-screen controls; the default "all" also includes off-screen and hidden content. Output is limited to max_chars (default 50000) and truncated at a line boundary with a note; narrow it with depth or ref_id. Password, one-time-code and payment field values are hidden. Lines show states such as (checked), (selected), (expanded), (collapsed), (pressed) and (disabled), and links show absolute URLs. Cross-origin iframe contents are included with refs like f7_ref_3.',
    inputSchema: {
      type: "object",
      properties: {
        tabId,
        filter: { type: "string", enum: ["interactive", "all"] },
        depth: { type: "integer", minimum: 1, description: "Maximum tree depth (default 15)." },
        ref_id: { type: "string", description: "Only return this element and its descendants." },
        max_chars: { type: "integer", minimum: 100, description: "Maximum output characters (default 50000)." },
      },
      required: ["tabId"],
    },
  },
  {
    name: "find",
    description: 'Find elements whose text, label, role or attributes match keywords in the query (keyword scoring, not semantic search). Returns up to 20 refs, best match first. Use words that appear on the page, e.g. "search box" or "add to cart button".',
    inputSchema: { type: "object", properties: { query: { type: "string" }, tabId }, required: ["query", "tabId"] },
  },
  {
    name: "form_input",
    description: "Set a form control by ref: text inputs and textareas (string), selects (option value or visible text), checkboxes (boolean), radio buttons (any value selects it), date/number/range inputs, and contenteditable elements. Fires input and change events so frameworks such as React notice the change. A ref to a wrapper such as a label or field container uses the single control inside it.",
    inputSchema: { type: "object", properties: { ref: { type: "string" }, value: { type: ["string", "boolean", "number"] }, tabId }, required: ["ref", "value", "tabId"] },
  },
  {
    name: "get_page_text",
    description: "Return the page's readable text, preferring the main content element; a page of several articles (posts, comments) returns all of them. Good for reading long pages without screenshots. Pass ref_id to read the full text of one element, e.g. a post that read_page shows shortened. Limited to max_chars (default 50000) with a truncation note.",
    inputSchema: { type: "object", properties: { tabId, ref_id: { type: "string", description: "Only return the text of this element (a ref from read_page or find)." }, max_chars: { type: "integer", minimum: 100 } }, required: ["tabId"] },
  },
  {
    name: "read_console_messages",
    description: "Read console output (log/info/warn/error/debug, uncaught errors, unhandled rejections) captured from the tab since its current origin loaded. Provide a pattern to keep the output focused.",
    inputSchema: {
      type: "object",
      properties: {
        tabId,
        onlyErrors: { type: "boolean", description: "Only errors and uncaught exceptions." },
        clear: { type: "boolean", description: "Clear the buffer after reading." },
        pattern: { type: "string", description: "Case-insensitive regular expression filter." },
        limit: { type: "integer", minimum: 1, description: "Maximum messages, most recent first kept (default 100)." },
      },
      required: ["tabId"],
    },
  },
  {
    name: "read_network_requests",
    description: "List HTTP requests made by the tab since its current origin loaded (method, URL, status). The buffer resets when the tab navigates to a different origin.",
    inputSchema: {
      type: "object",
      properties: {
        tabId,
        urlPattern: { type: "string", description: "Only requests whose URL contains this substring." },
        clear: { type: "boolean", description: "Clear the buffer after reading." },
        limit: { type: "integer", minimum: 1, description: "Maximum requests, most recent kept (default 100)." },
      },
      required: ["tabId"],
    },
  },
  {
    name: "resize_window",
    description: "Resize the Firefox window that contains the tab.",
    inputSchema: { type: "object", properties: { width: { type: "integer", minimum: 100, maximum: 7680 }, height: { type: "integer", minimum: 100, maximum: 4320 }, tabId }, required: ["width", "height", "tabId"] },
  },
  {
    name: "javascript_tool",
    description: "Run JavaScript in the page's own context, like a page script: it can read and change the DOM, window globals and page variables, call page functions, and fetch with the page's cookies. Returns the value of the last expression, strings as-is and other values as JSON; a returned promise is awaited. Do not use return statements. Top-level await works: the result is then the value of the code when it is a single expression, or undefined for several statements, so wrap those in (async () => { ...; return value })(). Runs in the top frame only, for up to 110 seconds; a page whose Content-Security-Policy blocks eval refuses it. Results longer than 100000 characters are truncated.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["javascript_exec"], description: 'Must be "javascript_exec".' },
        text: { type: "string", description: "JavaScript code to evaluate in the page." },
        tabId,
      },
      required: ["action", "text", "tabId"],
    },
  },
  {
    name: "file_upload",
    description: `Put local files into an <input type="file"> identified by ref, as if the user had picked them. Do not click file inputs: the native file picker cannot be operated. Paths are read by the MCP server (relative paths resolve against its working directory); total size up to ${MAX_UPLOAD_MB} MB.`,
    inputSchema: { type: "object", properties: { paths: { type: "array", items: { type: "string" }, minItems: 1 }, ref: { type: "string" }, tabId }, required: ["paths", "ref", "tabId"] },
  },
  {
    name: "upload_image",
    description: 'Give the page an image captured earlier in this session by computer screenshot or zoom, as a file. With ref to an <input type="file"> (hidden ones work), the image goes into the input; with ref to another element, or with coordinate, it is dropped there as a drag and drop, for drop zones such as editors and galleries. Use the Image ID printed with the screenshot. Provide either ref or coordinate.',
    inputSchema: {
      type: "object",
      properties: {
        imageId: { type: "string", description: 'Image ID from a screenshot or zoom result, e.g. "img_3".' },
        ref: { type: "string", description: "Element ref from read_page or find: a file input or a drop target." },
        coordinate: point("[x, y] in screenshot pixels of the drop target."),
        filename: { type: "string", description: 'File name the page sees. Default "image.jpg" for screenshots and "image.png" for zoom images.' },
        tabId,
      },
      required: ["imageId", "tabId"],
    },
  },
  {
    name: "browser_batch",
    description: "Run several browser tool calls in order in one round trip, stopping at the first error. Use it whenever you can predict the next steps, e.g. click → type → key Enter → screenshot. Coordinates refer to the latest screenshot of the tab, including one taken earlier in the same batch.",
    inputSchema: {
      type: "object",
      properties: {
        actions: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: { type: "object", properties: { name: { type: "string" }, input: { type: "object" } }, required: ["name", "input"] },
        },
      },
      required: ["actions"],
    },
  },
  {
    name: "gif_creator",
    description: "Record this session's browser actions and export them as an animated GIF. start_recording begins capturing a frame after each action (clicks, typing, scrolling, navigation, form input, uploads); take a screenshot right after starting and right before stopping so the first and last frames show the page. stop_recording keeps the frames, clear discards them. export renders the GIF with optional overlays (click circles, drag arrows, action labels, progress bar, watermark) and either downloads it (download: true) or drops it on the page at coordinate, like upload_image. At most 200 frames are kept, and exporting a long recording can take a minute or more.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["start_recording", "stop_recording", "export", "clear"] },
        tabId: { ...tabId, description: "A tab of this session; the recording belongs to the session, not the tab." },
        download: { type: "boolean", description: "export: save the GIF through Firefox's downloads." },
        coordinate: point("export: [x, y] in screenshot pixels of a drop target that should receive the GIF."),
        filename: { type: "string", description: 'export: file name. Default "recording-<timestamp>.gif".' },
        options: {
          type: "object",
          description: "export: overlays to draw, all on by default, and quality from 1 (best, slowest) to 30 (default 10).",
          properties: {
            showClickIndicators: { type: "boolean" },
            showDragPaths: { type: "boolean" },
            showActionLabels: { type: "boolean" },
            showProgressBar: { type: "boolean" },
            showWatermark: { type: "boolean" },
            quality: { type: "number", minimum: 1, maximum: 30 },
          },
        },
      },
      required: ["action", "tabId"],
    },
  },
  {
    name: "list_connected_browsers",
    description: "List the Firefox browsers (one per profile) running the add-on on this computer, with the browserId to pass to select_browser. The one this session uses has current: true.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "select_browser",
    description: "Use the Firefox browser with this browserId for this session's browser tools. Its windows and tabs are separate, so call tabs_context_mcp again afterwards.",
    inputSchema: { type: "object", properties: { browserId: { type: "string", description: "browserId from list_connected_browsers." } }, required: ["browserId"] },
  },
  {
    name: "switch_browser",
    description: "Move this session to the next connected Firefox browser when more than one runs the add-on, then call tabs_context_mcp. With a single browser it only reports which one is connected.",
    inputSchema: { type: "object", properties: {} },
  },
];

export const TOOL_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
