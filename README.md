# firefox-claude-bridge

[![Firefox](https://img.shields.io/badge/Firefox-140%2B-ff7139?style=for-the-badge)](https://www.mozilla.org/firefox/)
[![Node](https://img.shields.io/badge/Node-22%2B-5fa04e?style=for-the-badge)](https://nodejs.org/)
[![Version](https://img.shields.io/github/v/release/gabrielsitta4/firefox-claude-bridge?label=version&color=54a3d8&style=for-the-badge)](https://github.com/gabrielsitta4/firefox-claude-bridge/releases)
[![License](https://img.shields.io/badge/license-MIT-green?style=for-the-badge)](LICENSE)

Firefox add-on and local MCP bridge that let Claude Code drive Firefox: tabs, clicks, typing, page reading, forms, screenshots, JavaScript in the page, file and image uploads, console and network logs, and GIF recordings of what it did.

![A session filling in a form](screenshots/demo.gif)

The GIF above was recorded with the `gif_creator` tool. Each session works in its own tab group, and the page shows a Stop button while it is in use:

![A session tab group in Firefox](screenshots/session.png)

Fork of [Claude Code Bridge for Firefox](https://github.com/llyfn/claude-in-firefox) 0.4.0 by llyfn (MIT). It adds `javascript_tool`, `upload_image`, `gif_creator` and browser selection, and uses the tool names of the Claude in Chrome extension so prompts written for it work here. It is not on addons.mozilla.org: the signed add-on is in this repository's releases. Not affiliated with Anthropic or Mozilla.

## Install

Needs Firefox 140 or newer and Node 22 or newer.

1. Clone this repository and install the host:

   ```bash
   git clone https://github.com/gabrielsitta4/firefox-claude-bridge.git
   cd firefox-claude-bridge
   npm install
   npm run install-host      # registers the native host and adds the open-claude-in-firefox MCP server to Claude Code
   ```

2. Download the `.xpi` from [Releases](https://github.com/gabrielsitta4/firefox-claude-bridge/releases) and install it through `about:addons`, gear menu, "Install Add-on From File".

Run `npm run install-host` again after changing anything under `host/src`.

### Signing your own build

Firefox only keeps signed add-ons installed. To install a changed version, set your own add-on id in `extension/manifest.json` and `host/src/paths.js`, bump `version` in the manifest and in `package.json`, and sign it with your [addons.mozilla.org API key](https://addons.mozilla.org/developers/addon/api/key/) in `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`:

```bash
npx web-ext sign --channel=unlisted --source-dir extension --artifacts-dir web-ext-artifacts
```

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
