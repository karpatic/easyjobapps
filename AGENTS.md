# Repository guidance

## Repository workflow

- Work directly in the canonical `easyjobapps` checkout on `main`; do not create worktrees for this repository.
- Preserve unrelated changes and inspect `git status` before editing.
- Commit completed work with a scoped commit.
- The app remains branded Free Job Apps and has no application backend. GitHub Pages publishes the production `dist/` build at `easyjobapps.com`; deploy that site only when the active task explicitly requires it.
- Do not restore production API coupling, server routes, JWT/credit flows, Stripe, or remote application persistence.

## Pulling the private application materials

- When a participant asks for the latest repo, preserve local edits and update with `git pull --ff-only` on `main`. Never merge the retired history. If the checkout predates the history cleanup, keep it intact and use a fresh clone of the current repository.
- After pulling, run `node scripts/unpack-application-notes.js` from the repo root. This uses Node 22 and 7-Zip (`7zz` or `7z`). No npm install is needed for extraction. The helper reads `~/Desktop/<repo-name>pass.txt`, using the lowercase checkout folder name followed by `pass.txt` with no spaces. The file contains just the shared password on one line. With no file, use the hidden terminal prompt. Never pass the password as an argument, print it, request it in chat or store it in Git. For manual extraction, open `docs/application-notes.7z` with 7-Zip and select a private location outside the checkout.
- The command validates the two import folders, prints the location of `START-HERE.txt` and reuses the existing folder for the same archive. A changed archive goes into a separate directory. Preserve working copies and browser data. If app source or dependencies changed, follow the README for the local build and reload as needed. An archive-only change needs no rebuild.
- For first use or a requested import, save current work first. Choose **New** next to the profile selector. In **Settings → Local Folder**, click **Export Data** once if shown to enable the controls. Choose the participant’s own `Import` folder and click the **down arrow** to import. Check the bio and templates. Importing replaces active profile data and clears the loaded job. Never overwrite an existing profile on a routine pull.
- Only the encrypted, filename-protected archive belongs in Git. Keep plaintext, passwords, application credentials, API keys and raw folder exports out of commits, messages, release assets and builds. Folder export can write an API key in plaintext. Keep profiles separate and exclude keys from any future authorized archive refresh.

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
