# Agent reference: standalone side-panel architecture and development

This is an agent-oriented working reference for the standalone Free Job Apps Chrome extension. Current source and configuration remain authoritative when they differ from this document.

## Extension execution environments

### 1. Content scripts: page inspection and interaction

The raw content scripts listed in `manifest.json` run inside matched job pages at `document_idle`. They own page DOM inspection and form interaction.

Principal files, in manifest order:

- `shared/static_resources.js`
- `shared/model_choices.js`
- `shared/application_fields.js`
- `client/components/content/content_getForms.js`
- `client/components/content/content_fillForms.js`
- `client/components/content.js`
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

The optional Telegram bot runs outside this generic fetch bridge. The raw worker imports `dist/telegram.js`, built from `client/telegram_worker.js`. Only the extension popup can issue `telegramAction` commands. The worker calls Telegram directly and never logs the bot URL. It polls for 20 seconds at a time while active. A 30-second Chrome alarm restores interrupted loops. Browser startup, extension install and profile changes also reconcile saved bots.

`FreeJobAppsTelegram` in extension-origin IndexedDB stores the bot token, paired account, update offset, queue, local history and proposals per profile. The worker commits incoming work with the offset and saves generated replies before delivery. It publishes a token-free view through `chrome.storage.session`. The worker uses the linked profile's mirrored key, documents and applicant-specific posting with `shared/extension_chat.js`. Applying proposals requires a panel action.

The same worker bundle loads `client/device_worker.js` independently of Telegram. The extension Workspace and the worker serialize writes to `FreeJobAppsWorkspace` under the same Web Lock. Only a wake signal crosses the message boundary. The worker resolves the applicant, employer grant, posting and PDF from the current checkpoint and persists each attempt before sending. A worker restart may resume a public read. Never retry a recorded send automatically. See [paired application setup](docs/workspace.md#apply-from-either-paired-computer-in-chrome).

The side panel keeps ordinary postings shared. A Workspace-linked active job and its documents belong to the linked applicant. The selected applicant's `postData` mirrors that record for content scripts. Portable folder exports omit that linked record.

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

### 4. Workspace tab

`ProfileSwitcher` opens the packaged `workspace/index.html` through `chrome.tabs.create`. The tab runs native modules. Only the extension context can import `workspace/extension.js` dependencies via `chrome.runtime.getURL`. The adapter uses explicit local copy actions. Account or peer sync operates on the Workspace copy. The legacy side panel keeps its own profile registry, settings, credentials and folder sync.

Coordinate registry changes with `withProfileRegistry` and SQL writes with `withTableLock`. Always acquire the registry lock first when both are needed. Under the SQL lock, re-read tables from IndexedDB so a stale panel cannot erase newly appended rows. Copying into Chrome appends a new profile, preserves the current selection and updates open pickers through a storage change event. Separate IndexedDB entries for PDF copies keep large binary values out of repeated SQL reads. `deleteProfileRecords` removes each profile’s attached PDF copies.

The optional local owner link lives in `p.preferences.extension` in the Workspace checkpoint. `transferJob` revalidates the link and extension registry under lock, then appends the job to the selected applicant's history. `posts.meta.workspaceRequest` binds the Workspace and panel applicant IDs, job ID and request ID. Reuse the existing row on retries. Keep that metadata intact through edits. Ordinary jobs may follow the selected applicant, but a linked job and its notes stay scoped to the linked profile. The transfer records a saved job only. It creates no submission attempt, grant or receipt.

The release ZIP needs the Workspace browser files and helper modules listed in `output.js`. When checking a new import, test the packaged output in a disposable extension profile with synthetic data, since a repository-root load may hide missing package files.

## Message families

The extension uses one-shot messages.

### `toContentAction`

Transport: `chrome.tabs.sendMessage(tabId, ...)`.

Senders: side panel or service worker.

Receiver: content script in a specific tab.

Current actions include:

- `getPost`
- `apply`
- `reviewField`
- `postDataUpdated`
- `askQuestion`

### `toAppAction`

Transport: `chrome.runtime.sendMessage(...)`.

Senders: content script or service worker.

Receiver: side-panel bridge.

Current actions include:

- `handleAutoLoad`
- `handleAutoApply`
- `showApplyResult` (context menu)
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
3. `content_getForms.js` reads a clone of the description or falls back to generic page text. The panel receives the result directly and calls `handleAutoLoadJobResponse`. Context-menu loads use `handleAutoLoad` through the bridge.
4. React processes the text through the local `/extension_post_create` route and updates `postData`. A missing job opens the manual entry form.

## Apply journey

1. `App_Apply_Upload_Post.js` sends the active profile ID and session, selected job, editor data, settings, bio and key availability to the tab.
2. Local rules select a site wrapper or an ordinary application form. LinkedIn controls its own navigation. All sites use the same field checks and fill logic. Keep sensitive choices manual and preserve existing answers.
3. The worker authorizes form requests for the matching profile. The panel compiles PDFs locally. `handleAutoApply` carries generated resume data back to React.
4. Unresolved fields appear in `ApplicationAssistant.js`. The page retains the elements. A `reviewField` message can locate one field or fill a still-empty ordinary field under the same review ID, URL, profile and session. The assistant has no navigation, upload or submission tools.
5. `ModelChoices.js` stores task priorities under `applySettings.models`. `shared/model_choices.js` retries only the OpenAI request and keeps the same profile and key. Leave application actions outside that loop.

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
- `packages/freejobapps-chrome-extension-1.0.11.zip`: generated by `npm run package` and ignored by git.

Do not assume edits to root sources have reached `dist/`, `output/`, or a package ZIP without running the relevant command.

## Known hazards to check before changing adjacent code

- Opening the side panel from the context menu and immediately scraping can deliver `handleAutoLoad` before React publishes its handler.
- Context-menu broadcasts can reach multiple open panels. Field reviews carry a tab-local review ID.
- The worker's `qareply` context-menu action still has no matching content-script dispatch branch.
- Content-script state is transient and tab-scoped; durable state belongs in Chrome storage or IndexedDB.
- `client/table.js` still mentions localStorage in an obsolete comment. The implementation uses IndexedDB.
