# Static Website and Standalone Chrome Extension Architecture

Free Job Apps is a standalone Chrome extension whose production `dist/` also powers the static website at `easyjobapps.com`. The previous login/account server, Stripe credits, `/llm` proxy, and application-server runtime have been removed.

## Build Output

- `webpack.config.js` has one app entry: `client/components/App_Index.js` -> `dist/popup.js`.
- `HtmlWebpackPlugin` writes `dist/index.html` with `<div id="root"></div>` and a `<script src="content_popup.js"></script>` bridge before the React bundle.
- `CopyWebpackPlugin` copies `client/components/app/content_popup.js`, `pdf.worker.mjs`, the favicon, and the browser-local PDF runtime into `dist/`. Copyleft source archives stay out of executable `dist/pdf` and are included under packaged `SOURCE/`.
- `npm run build` runs Webpack in production mode, then `node output.js`.
- `output.js` assembles `output/` from `manifest.json`, raw content scripts, the raw service worker, `dist/`, icons, and top-level template assets in `rsc/`.
- `npm run package` builds `output/` and writes a deterministic ZIP under `packages/`.
- In development, `npm run start` runs Webpack Dev Server on port `3011` with no backend proxy.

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
- `client/components/app/content_popup.js`: side-panel bridge loaded by `dist/index.html`.
- `client/components/content.js`: root content script loaded into matched pages.
- `client/components/content/content_getForms.js`: extracts job descriptions and form structures.
- `client/components/content/content_fillForms.js`: generates answers/documents and fills non-LinkedIn forms.
- `client/components/content/content_linkedin.js` and `content_linkedin_utils.js`: LinkedIn Easy Apply flow.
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
- `apply`: fill supported forms through generic handlers or LinkedIn handlers.
- `postDataUpdated`: acknowledge updated post data.
- `askQuestion`: auxiliary extension question answering.

### Content Script to App

Content scripts send app-directed messages with `toAppAction`.

- `content_getForms.js` sends `handleAutoLoad`.
- `content_fillForms.js` sends `handleAutoApply`.
- `content_fillForms.js` sends `compileLocalPdf`; `content_popup.js` runs the packaged compiler and responds with a PDF data URL.

`content_popup.js` listens for those messages and calls React handlers exposed on `window`.

### Content Script to Service Worker

`content.js` defines `window.fetchResource(...)`, which sends:

```js
chrome.runtime.sendMessage({ toSwAction: 'fetchData', url, options })
```

The service worker validates the URL against the standalone boundary, performs the fetch, serializes JSON/text/binary data, and returns it to the content script.

## Storage and API Boundaries

- React startup reads `userData` and `postData` through `window.getChromeStorage`.
- React state changes write the same records through `window.setChromeStorage`.
- Telegram relay On/Off is a per-profile browser-local preference. Off suppresses relay startup, polling, sync, and reset requests even when a saved relay UUID remains; cross-browser toggle synchronization is intentionally ignored while locally off.
- Local shared routes use IndexedDB through `client/table.js`.
- AI calls require `userData.openaikey[0].text` and go to OpenAI directly.
- PDF generation is browser-local. Pandoc expands the existing YAML/Markdown templates in one worker and SwiftLaTeX compiles the resulting LaTeX in a fresh second worker. No compiler input or output crosses the network.
- There is no Google sign-in, account auth, JWT, billing, credit balance, Stripe checkout, server `/llm` proxy, or legacy production API path.

## Package Boundary

The distributable ZIP intentionally includes only:

- `manifest.json`
- built `dist/` assets without source maps
- raw service worker and content scripts referenced by the manifest
- `shared/static_resources.js`
- required top-level `rsc` icons/templates/images
- a `SOURCE/` tree containing Free Job Apps source and exact corresponding-source archives for redistributed copyleft WebAssembly binaries

It intentionally excludes `node_modules`, `.vscode`, secrets, source maps, server/deployment code, generated stats, source-only sample files, and package recursion.
