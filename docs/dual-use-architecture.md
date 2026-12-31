# Static Website and Standalone Chrome Extension Architecture

Free Job Apps has a standalone Chrome extension, a static website at `easyjobapps.com` and an optional hosted workspace at `app.easyjobapps.com`. The extension’s side panel works independently of the hosted service. The website publishes the built files from the `gh-pages` branch. The hosted workspace has its own release cycle.

## Build Output

- Webpack builds the React app from `client/components/App_Index.js` into `dist/popup.js`. It bundles the Telegram and device application workers from `client/telegram_worker.js` into `dist/telegram.js`. The raw extension service worker loads the latter with `importScripts`.
- `HtmlWebpackPlugin` writes the public landing page from `static/index.html` to `dist/index.html`. The Chrome manifest opens `dist/popup.html`, which loads the `content_popup.js` bridge before the React bundle. The static site’s `dist/workspace/index.html` redirects to the hosted workspace.
- `CopyWebpackPlugin` copies `client/components/app/content_popup.js`, `pdf.worker.mjs`, the favicon, and the browser-local PDF runtime into `dist/`. Copyleft source archives stay out of executable `dist/pdf` and are included under packaged `SOURCE/`.
- `npm run build` runs Webpack in production mode, then `node output.js`.
- `output.js` assembles `output/` from `manifest.json`, raw content scripts, the raw service worker, the allowlisted Workspace page and modules, `dist/`, icons, and top-level template assets in `rsc/`.
- `npm run package` builds `output/` and writes a deterministic ZIP under `packages/`.
- In development, `npm run start` runs Webpack Dev Server on port `3011` with no backend proxy.

## Optional Workspace tab

Choose **Workspace** beside the profile picker in the Chrome side panel. Chrome opens `workspace/index.html` in its own extension tab. It runs the same unbundled editor as the self-hosted web client. Local profiles and existing panel features remain available without an account. Hosted sharing and peer connections require separate setup in Workspace.

**Import from extension** reads only the selected applicant into a new local workspace. **Copy into extension** creates a separate profile in Chrome and leaves the current profile selected. These are independent copies. Future edits and access changes do not propagate between copies. The adapter carries contact details, bio, skills, plain template text, workspace PDFs and saved jobs. It excludes AI settings, bot credentials, active drafts, custom template code, permissions, submission receipts and change history. Review personal information in free text and documents before sharing.

**Link side panel profile** separately pairs a local Workspace owner with one local extension profile in this browser. A user can then append a single saved job by employer, title, description/notes and public posting URL. A link confers no submission authority. The adapter leaves the active selection, existing jobs and documents untouched. The link remains outside the sync log and does not travel with a profile copy.

**Background Auto-apply** in the extension Workspace processes saved Recruitee jobs with Chrome running. The applicant can cover all supported Recruitee employers or choose one, set a title filter, choose a résumé and include a directly paired manager with submission access. Each enabled computer can apply independently. Attempts, receipts and permission changes travel during sync. Two disconnected devices can send before either sees the other’s receipt. Browser permissions and local pauses stay on each computer. See [setup and limits](workspace.md#apply-from-either-paired-computer-in-chrome).

## Hosted workspace

The Telegram Mini App, signed-in browser and installed web app share the hosted client and account permissions. The host runs scheduled searches, application workers and question routing even with the editor closed. A separate sender delivers private Telegram alerts. The standalone Chrome worker does not consume this hosted queue.

- `workspace/boards.js` presents the host’s search and delivery states. `workspace/home.js` counts searches with active delivery rules. Application receipts track confirmed submissions separately. New Telegram beta profiles start with Auto-apply and owner alerts enabled. New daily schedules offer two scans and delivery after each scan.
- The owner can include a draft-only manager’s current schedules together. The host records the schedule versions separately from the manager’s access. Later changes by that manager require a new owner instruction to include the changed schedules. Independent alert preferences, explicit pauses and narrower delivery rules still apply.
- The host reuses public results for comparable searches over a two-hour interval and filters matches per applicant. Supported Ashby, Greenhouse and Workday searches use browser workers. Recruitee uses a public form API for a subset of postings. Lever supports search and preparation. See [provider coverage](workspace.md#job-boards-in-telegram).
- `workspace/team.js` displays assigned questions and answer reuse choices. A supported application can resume after the last required answer. The host rechecks eligibility and records an attempt before sending. An uncertain result requires reconciliation before a retry.

## Runtime Detection

- `client/components/App_Index.js` sets `body[data-chrome-extension="true"]` in extension mode so CSS can adapt to the narrow side panel.
- `client/components/app/content_popup.js` checks for Chrome extension APIs. When available, storage and active-tab messaging use Chrome APIs. Otherwise storage falls back to `localStorage` for local browser rendering.
- `shared/static_resources.js` points template/image fetches at packaged extension resources through `chrome.runtime.getURL('rsc')`, or at `/rsc` when served by the Webpack dev server.
- `shared/endpoints.js` keeps `r_endpoint()` disabled and exposes only packaged static-resource resolution.

## Main Entry Points

- `client/components/App_Index.js`: React side-panel bootstrap.
- `client/components/app/App_Apply.js`: main apply/document workflow after bootstrap.
- `client/components/app/apply/App_Apply_Upload_Post.js`: Load Job, manual job upload, Apply button, and extension response handlers.
- `client/components/app/apply/App_Apply_Tab_Settings.js`: local settings, including the OpenAI API key and profile bio.
- `client/components/app/content_popup.js`: side-panel bridge loaded by `dist/popup.html`.
- `client/components/content.js`: root content script loaded into matched pages.
- `client/components/content/content_getForms.js`: extracts job descriptions and form structures.
- `client/components/content/content_fillForms.js`: shared form answers, attachments and field review.
- `client/components/content/content_linkedin.js` handles LinkedIn Easy Apply navigation.
- `ApplicationAssistant.js` displays unresolved fields. `client/application_advice.js` requests optional drafts. `shared/application_fields.js` limits suggestions to ordinary fields.
- `ModelChoices.js` saves the selected profile’s model priorities. The panel, content scripts and Telegram worker use `shared/model_choices.js` for ordered retries on the chosen provider.
- `client/components/service-worker.js`: Manifest V3 background service worker.
- `client/local_pdf.js`: fresh-worker Pandoc template expansion and SwiftLaTeX PDF compilation.
- `client/table.js`: small IndexedDB-backed SQL-like table adapter used by local shared routes.
- `shared/routes.js`: local route table.
- `client/router.js`: browser router that dispatches shared local handlers.

## Message Routing

The app, content scripts, and service worker use namespaced message fields so each layer ignores messages meant for another layer.

### App to Content Script

`App_Apply_Upload_Post.js` calls `window.passToContent(...)`, defined in `content_popup.js`.

`content_popup.js` does:

1. `chrome.tabs.query({ active: true, currentWindow: true })`
2. `chrome.tabs.sendMessage(tab.id, { toContentAction: action, data: options })`

Content-side actions handled by `content.js` include:

- `getPost`: read job context through `content_getForms.js`.
- `apply` runs site detection, generic handling and a handoff for unresolved fields.
- `reviewField` locates a field or fills a user-approved answer on the original form.
- `postDataUpdated`: acknowledge updated post data.
- `askQuestion`: auxiliary extension question answering.

### Content Script to App

Content scripts send app-directed messages with `toAppAction`.

- `content_getForms.js` returns the job directly to the panel and sends `handleAutoLoad` for context-menu requests. The worker forwards context-menu application results through `showApplyResult`.
- `content_fillForms.js` sends `handleAutoApply`.
- `content_fillForms.js` sends `compileLocalPdf`; `content_popup.js` runs the packaged compiler and responds with a PDF data URL.

`content_popup.js` listens for those messages and calls React handlers exposed on `window`.

### Content Script to Service Worker

Content scripts request templates and profile-scoped form completions through the worker.

```js
chrome.runtime.sendMessage({ toSwAction: 'fetchData', url, options })
```

The service worker validates the URL against the standalone boundary, performs the fetch, serializes JSON/text/binary data, and returns it to the content script.

## Storage and API Boundaries

- React startup reads `userData` and `postData` through `window.getChromeStorage`.
- React state changes write the same records through `window.setChromeStorage`.
- Optional Telegram chat uses one dedicated personal bot per profile in Chrome 120+. The hosted @EasyJobAppsBot identity is reserved for the Mini App. Existing Chrome pairings with that bot stay dormant and retain their history. An expiring link pairs a single private account. The worker long-polls Telegram directly and resumes from a per-profile queue and offset in extension IndexedDB. It can reply with the panel closed. Chrome and the computer must stay awake. The bot token stays out of folder sync and content-script messages. Browser and Telegram histories are separate. Review edits in the panel. Old hosted relay identifiers are ignored.
- Local shared routes use IndexedDB through `client/table.js`.
- Side-panel AI calls go directly to OpenAI or the profile’s chosen OpenAI-compatible endpoint. Chrome checks access to custom origins. Hosted Telegram AI has separate per-account settings and credentials.
- PDF generation is browser-local. Pandoc expands the existing YAML/Markdown templates in one worker and SwiftLaTeX compiles the resulting LaTeX in a fresh second worker. No compiler input or output crosses the network.
- Only Workspace uses optional host accounts. The original side panel continues to operate locally. The former billing, credit balance, Stripe checkout, server `/llm` proxy and production API remain removed.

## Package Boundary

The distributable ZIP intentionally includes only:

- `manifest.json`
- built `dist/` assets without source maps
- raw service worker and content scripts referenced by the manifest
- `shared/static_resources.js`, `shared/model_choices.js` and `shared/application_fields.js`
- unbundled `workspace/` UI files, `client/table.js`, `client/profile_storage.js`, `shared/job_transfer.js` and `miniapp/portable.js`
- required top-level `rsc` icons/templates/images
- a `SOURCE/` tree containing Free Job Apps source and exact corresponding-source archives for redistributed copyleft WebAssembly binaries

It intentionally excludes `node_modules`, `.vscode`, secrets, source maps, server/deployment code, generated stats, source-only sample files, and package recursion.
