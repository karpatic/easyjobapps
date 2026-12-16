# Repository guidance

## Repository workflow

- Work directly in the canonical `easyjobapps` checkout on `main`; do not create worktrees for this repository.
- Preserve unrelated changes and inspect `git status` before editing.
- Commit completed work with a scoped commit.
- The app remains branded Free Job Apps and has no application backend. GitHub Pages publishes the production `dist/` build at `easyjobapps.com`; deploy that site only when the active task explicitly requires it.
- Do not restore production API coupling, server routes, JWT/credit flows, Stripe, or remote application persistence.

## Architecture reference

Before changing the Chrome side panel, content scripts, service worker, storage flow, message routing, Webpack configuration, or development scripts, read:

- `agent_sidepanel_architecture.md` — agent-oriented component boundaries, message journeys, state ownership, development/reload workflow, and known hazards.
- `docs/dual-use-architecture.md` — human-facing web/extension architecture overview.

Treat `manifest.json`, `package.json`, `webpack.config.js`, and current source code as authoritative when they differ from documentation.

## Standalone runtime and storage boundaries

- Free Job Apps has no application server or backend database. Do not restore server routes, JWT/credit flows, Stripe, remote application persistence, or production API coupling.
- `npm run start` runs Webpack Dev Server only, currently on port `3011`; it serves development assets and is not an application backend.
- The old SQL-shaped application API is intentionally retained in the browser. `client/router.js` calls the local handlers in `shared/`, `shared/queryDb.js` adapts their SQL-like queries to `client/table.js`, and `client/table.js` persists the emulated tables in IndexedDB (`FreeJobAppsDB`).
- IndexedDB is the durable source for SQL-shaped profile/application records. `chrome.storage.local` holds extension-wide records such as `userData` and `postData` that must be available to the side panel, service worker, and content scripts; profile values loaded from IndexedDB may therefore also be mirrored inside `chrome.storage.local.userData`.
- `localStorage` is only for small, disposable UI/helper state. The intended allowlist is `activeTab`, `postText`, `storageNotice`, and `tour` (with the durable dismissed value `"never"`). Do not put the OpenAI key, profile fields, templates, application history, PDFs/base64, synced-folder data, or other durable records in `localStorage`. Existing uses outside this narrow allowlist are migration debt, not architectural precedent.
- The OpenAI API key is a local profile field. Its durable SQL-shaped record is the `userinfo` row with `label = "openaikey"` in IndexedDB; React keeps a transient editing copy, and `chrome.storage.local.userData` mirrors the loaded value so the service worker can authorize direct OpenAI requests. Optional local-folder sync deliberately writes the key in plaintext to `free-job-apps-profile.json`. The key must never be sent to or stored by an app server because no app server exists.
