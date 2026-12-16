# Agent reference: standalone side-panel architecture and development

This is an agent-oriented working reference for the standalone Free Job Apps Chrome extension. Current source and configuration remain authoritative when they differ from this document.

## The three execution environments

### 1. Content scripts: page inspection and interaction

The raw content scripts listed in `manifest.json` run inside matched job pages at `document_idle`. They own page DOM inspection and form interaction.

Principal files, in manifest order:

- `shared/static_resources.js`
- `client/components/content/content_getForms.js`
- `client/components/content/content_fillForms.js`
- `client/components/content.js`
- `client/components/content/content_linkedin_utils.js`
- `client/components/content/content_linkedin.js`

Keep the content scripts raw and preserve their relative order because they communicate through shared globals in the content-script world.

### 2. MV3 service worker: privileged extension operations

`client/components/service-worker.js` owns:

- context menus
- opening the side panel
- extension-level message handling
- privileged fetches inside the explicit standalone boundary
- extension reload and active-page refresh during `npm run start`

Allowed privileged fetches are narrowly scoped:

- packaged extension resources under this extension origin
- OpenAI chat completions at `https://api.openai.com/v1/chat/completions`, with the user-saved OpenAI API key

There is no app-server `/llm` fallback, JWT/credit branch, legacy production API, Stripe flow, or application-server runtime. The production `dist/` is also served as the static `easyjobapps.com` website.

### 3. Side-panel page: React interface

The extension side panel points to `dist/popup.html`. Webpack creates that page from `client/components/App_Index.js`, emits `dist/popup.js`, and copies the browser-local PDF runtime into `dist/pdf/`.

The panel owns:

- visible React interface
- local profile, template, settings, and job state presented to the user
- Load Job and Apply operations
- normalizing and saving scraped job data
- persisting `userData` and `postData`
- displaying generated resumes, cover letters, and responses
- compiling PDFs locally with packaged Pandoc and SwiftLaTeX WebAssembly workers

`client/components/app/content_popup.js` bridges the React page and Chrome APIs. Webpack copies it into `dist/`, and generated `dist/popup.html` loads it before the deferred React bundle.

## Message families

The extension uses one-shot messages.

### `toContentAction`

Transport: `chrome.tabs.sendMessage(tabId, ...)`.

Senders: side panel or service worker.

Receiver: content script in a specific tab.

Current actions include:

- `getPost`
- `apply`
- `postDataUpdated`
- `askQuestion`

### `toAppAction`

Transport: `chrome.runtime.sendMessage(...)`.

Sender: content script.

Receiver: side-panel bridge.

Current actions include:

- `handleAutoLoad`
- `handleAutoApply`
- `compileLocalPdf` (content script request; the side-panel bridge responds with the generated PDF data URL)
- `reloadSidePanel`

The bridge invokes React handlers published on `window`, including `handleAutoLoadJobResponse`, `handleAutoApplyResponse`, `reloadApp`, and `handleTabClick`.

### `toSwAction`

Transport: `chrome.runtime.sendMessage(...)`.

Senders: content script or side-panel bridge.

Receiver: service worker.

Current actions include:

- `fetchData`
- `openSidepanel`
- `updatesw`

## Load Job journey

1. The user clicks Load Job in `App_Apply_Upload_Post.js`.
2. `content_popup.js` queries the active tab and sends `toContentAction: "getPost"`.
3. `content.js` checks local profile context and calls the page-specific or generic scraper.
4. `content_getForms.js` scrapes the page and broadcasts `toAppAction: "handleAutoLoad"`.
5. `content_popup.js` passes the result to `window.handleAutoLoadJobResponse`.
6. React processes the data through the local `/extension_post_create` route, updates `postData`, and persists it through Chrome storage.
7. The panel sends `postDataUpdated` back to the active content script.

The Load Job button relies on the `handleAutoLoad` broadcast side channel, not primarily on the direct `getPost` response.

## Apply journey

1. The user clicks Apply in the side panel.
2. The panel sends `toContentAction: "apply"` with current `postData` and `userData`.
3. The content script inspects the form and fills it with page-specific or generic logic.
4. OpenAI requests go through the service worker fetch boundary. PDF requests from content scripts go to the open side panel, where packaged Pandoc and SwiftLaTeX workers compile locally.
5. Generated resume or cover-letter data is sent back to the panel as `toAppAction: "handleAutoApply"`.
6. React updates the visible document/application state and keeps PDF base64 data in `postData`.

## State boundaries

- React state: current interface and document/job state.
- IndexedDB via `client/table.js`: durable SQL-shaped local route tables for profile records, templates, companies, and posts. The browser-side SQL reimplementation replaces the removed server/database path.
- `chrome.storage.local`: extension-wide records such as `userData` and `postData` needed across the panel, service worker, and content scripts. Loaded IndexedDB profile fields, including the OpenAI key, are mirrored in `userData` for those consumers.
- Side-panel `localStorage`: small, disposable UI/helper state only. Its intended allowlist is `activeTab`, `postText`, `storageNotice`, and `tour` (where `"never"` records dismissal). Other current localStorage uses are migration debt and must not be copied into new work.
- Content-script globals: transient state scoped to an injected tab.
- Worker globals: ephemeral and unsafe as the sole source of required state.

The OpenAI key follows this path:

1. Settings keeps the current field value in React state while editing.
2. `/userinfo_update_single` runs locally through `client/router.js` and writes an `openaikey` row to the IndexedDB-backed `userinfo` table.
3. App profile state is refreshed from that local route and mirrored into `chrome.storage.local.userData`.
4. The service worker reads `userData.openaikey[0].text` and adds it only to direct OpenAI request authorization.
5. If local-folder sync is used, `free-job-apps-profile.json` includes the key in plaintext by explicit product design.

The key does not belong in localStorage and there is no app server copy.

## Development without a production build

After a first build, load the repository root once from `chrome://extensions` with Developer Mode enabled, then run:

```bash
npm run start
```

This runs Webpack Dev Server on port `3011`, watches `client/**/*`, and writes rebuilt React assets to `dist/`. The root manifest continues to load the raw service worker and content scripts directly.

The service worker connects to Webpack's existing `/ws` endpoint. On a new successful build hash or a watched static-file change, it:

1. stores the build hash to prevent a reload loop;
2. refreshes the active tab so content scripts are reinjected;
3. calls `chrome.runtime.reload()` to reload the root extension and worker.

The first installation of this watcher logic may require one manual extension reload because the previously loaded worker cannot execute code it has not loaded. Subsequent rebuilds reload automatically.

### Attach Chrome DevTools CLI to the existing browser

Use the existing Chrome profile when its extension storage contains the profile or application state under test. Do not let `chrome-devtools` silently launch an isolated browser, because that browser will not share the loaded extension or its local state.

1. In the existing Chrome window, open `chrome://inspect/#remote-debugging` and enable remote debugging. Browser-control approval prompts must be accepted by the human.
2. Start the CLI daemon with both auto-connect and the explicit Chrome user-data directory:

```bash
chrome-devtools stop 2>/dev/null || true
rm -f /run/user/$(id -u)/chrome-devtools-mcp/server.sock
chrome-devtools start \
  --autoConnect \
  --userDataDir="$HOME/.config/google-chrome" \
  --headless=false \
  --categoryExtensions=true \
  --experimentalIncludeAllPages=true \
  --performanceCrux=false \
  --usageStatistics=false
chrome-devtools status
chrome-devtools list_pages
```

3. `list_pages` should show the user's existing tabs and the extension service worker. To expose the side-panel target, run `chrome-devtools list_extensions`, then `chrome-devtools trigger_extension_action <extension-id>` and list pages again.
4. Raw content scripts are not hot-swapped inside an already loaded page. After a watcher-driven extension reload or a source edit under `client/components/content/`, reload the target job tab before sending `getPost` or `apply`; otherwise Chrome can report `Receiving end does not exist` or execute stale content-script code.

Do not run browser commands before the daemon is connected to the explicit user-data directory: the CLI fallback can launch a separate isolated Chrome instance and create misleading blank pages.

### CAPTCHA-safe final submission handoff

Remote debugging and browser automation can make a legitimate application look unusual to reCAPTCHA. Use browser control for inspection and autofill only; treat final submission as a separate human step unless a specific site has been proven not to reject the controlled session.

Before a reCAPTCHA-protected submission:

1. verify the generated documents and required fields while browser control is available;
2. stop the `chrome-devtools` daemon;
3. have the human disable Chrome remote debugging/browser control;
4. refresh and rerun the extension's Apply action if the site discarded the filled form; and
5. have the human click the final Submit button and verify the site's success confirmation.

Do not automatically disable the user's VPN, ad blocker, privacy extensions, or other security controls. If reCAPTCHA still rejects the submission after browser control is removed, explain the site's stated troubleshooting options and let the human choose which privacy/network setting to change.

## Build and package distinction

- Repository root: raw extension sources plus generated `dist/`; suitable for unpacked development.
- `dist/`: generated React/index assets.
- `output/`: generated by `npm run build` and ignored by git.
- `packages/freejobapps-chrome-extension-1.0.0.zip`: generated by `npm run package` and ignored by git.

Do not assume edits to root sources have reached `dist/`, `output/`, or a package ZIP without running the relevant command.

## Known hazards to check before changing adjacent code

- Generic scraping removes elements from the live page instead of scraping a clone.
- Opening the side panel and immediately scraping can deliver `handleAutoLoad` before React publishes its handler.
- Operations lack request IDs and stable tab correlation, so switching tabs during asynchronous work can misroute follow-up messages.
- The worker's `qareply` context-menu action still has no matching content-script dispatch branch.
- Content-script state is transient and tab-scoped; durable state belongs in Chrome storage or IndexedDB.
- Some legacy content-script helpers still write values outside the localStorage allowlist, and `client/table.js` retains an obsolete comment claiming its data is stored in localStorage even though the implementation uses IndexedDB. Treat both as cleanup debt, not current architecture.
