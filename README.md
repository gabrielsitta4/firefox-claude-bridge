# firefox-claude-bridge

Firefox add-on and local MCP bridge that let Claude Code drive Firefox: tabs, clicks, typing, page reading, forms, screenshots, JavaScript in the page, file and image uploads, console and network logs, and GIF recordings of what it did.

Fork of [Claude Code Bridge for Firefox](https://github.com/llyfn/claude-in-firefox) 0.4.0 by llyfn (MIT). It adds `javascript_tool`, `upload_image`, `gif_creator` and browser selection, and uses the tool names of the Claude in Chrome extension so prompts written for it work here. It is signed as an unlisted add-on for personal use and is not on addons.mozilla.org.

## Install

Needs Firefox 140 or newer and Node 22 or newer.

```bash
npm install
npm run install-host      # registers the native host and adds the open-claude-in-firefox MCP server to Claude Code
```

The add-on must be signed before Firefox will keep it installed. Bump `version` in `extension/manifest.json` and `package.json`, then:

```bash
set -a; . ~/.config/amo/credentials; set +a
npx web-ext sign --channel=unlisted --source-dir extension --artifacts-dir web-ext-artifacts
```

Install the `.xpi` from `web-ext-artifacts/` through `about:addons`, gear menu, "Install Add-on From File". Run `npm run install-host` again after changing anything under `host/src`.

## Tools

`tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp`, `navigate`, `computer`, `read_page`, `find`, `form_input`, `get_page_text`, `javascript_tool`, `read_console_messages`, `read_network_requests`, `resize_window`, `file_upload`, `upload_image`, `gif_creator`, `browser_batch`, `list_connected_browsers`, `select_browser`, `switch_browser`.

Each Claude Code session works in its own tab group in the window you are using and can only touch tabs in it. The add-on options can give each session a window of its own instead. A second Firefox profile with the add-on serves its own socket, and `select_browser` moves a session to it.

Not possible in Firefox: OS-level input (CSS `:hover`, native `<select>` popups and file pickers, sites that only accept trusted events) and the Chrome extension's shortcuts, which depend on its side panel.

## Safety

The add-on works in your real profile, with your logins. `javascript_tool` runs any code in the page, including requests with your cookies. Console and network logs are kept only for tabs that belong to a session. The bridge only accepts connections from your user account (a private Unix socket; on Windows a named pipe checked with a key).

## Tests

```bash
npm test
npm run lint
MOZ_HEADLESS=1 FIREFOX_BIN=/usr/bin/firefox npm run e2e   # real Firefox in a temporary profile, no window
```

## License

MIT, see `LICENSE`. GIF encoding uses [gifenc](https://github.com/mattdesl/gifenc) by Matt DesLauriers (MIT, `extension/vendor/gifenc/LICENSE.md`).
