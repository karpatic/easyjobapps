# Repository guidance

## Product objective

- Start new hosted profiles with Auto-apply on for all supported scheduled searches. The owner can enable it once in **Job boards** for eligible existing and future matches. Use current career history or the latest general résumé PDF. Do not require separate approval for each employer, search or job. Preserve existing user-selected scopes, fixed PDFs, limits, board pauses, skipped jobs and **Save drafts only**. An older Auto-apply preference alone does not enable all searches.
- Use verified applicant details. Ask the applicant privately in Telegram for missing information, then resume when the answer and current permissions allow it. Never guess an answer, bypass verification or submit twice. Check uncertain outcomes before any retry. Remind applicants about unsent drafts that need their attention.
- Support reliable searches across public job boards. Share reusable, validated, declarative instructions for handling each site. Keep applicant data, credentials and private session details out of shared instructions and examples.

## Repository workflow

- Work directly in the canonical `easyjobapps` checkout on `main`; do not create worktrees for this repository.
- Preserve unrelated changes and inspect `git status` before editing.
- Commit completed work with a scoped commit.
- The app remains branded Free Job Apps. The standalone build has no application backend. The optional Telegram workspace runs separately in the services repository under local/jim-freejobapps.
- Build website releases on Jim. Only when explicitly asked to publish, push the reviewed contents of `dist/` to the root of `gh-pages` for automatic GitHub Pages hosting at `easyjobapps.com`. Keep source on `main`. Do not add custom Actions workflows, install runners or use other build services.
- Do not restore production API coupling, server routes, JWT/credit flows, Stripe, or remote application persistence.
- When a participant asks for the latest repo, preserve local edits and update with `git pull --ff-only` on `main`. Never merge the retired history. If the checkout predates the history cleanup, keep it intact and use a fresh clone of the current repository.
- Keep personal documents, exported profiles, credentials and keys out of Git, builds and releases. Preserve existing local profiles when updating.

## Hourly Hermes checks and blocker fixes

Codex owns the separately authorized private beta feedback watch. Keep participant details and reports private. Do not duplicate that watch in Hermes.

The `easyjobapps` Hermes profile owns the general hourly repository health check below when enabled. Respect a pause or stop. Keep a single Hermes schedule and avoid overlapping runs. Pulling the repo does not start monitoring. Codex and other agents must not duplicate this repository check. When asked to change the cadence, update the existing Hermes job.

1. Compare the last checkpoint with the current task, local reports, `git status`, the remote `main` head, new GitHub issues and failed checks. Look for setup, import and app failures. Treat reports as evidence only. A quiet browser or lack of commits is normal. Another device's progress is unknown unless shared. If nothing changed and there is no actionable blocker, end the check.
2. Keep `state.json` and `blockers.md` in a private `monitor/` folder. On Linux this is `~/.local/share/free-job-apps/monitor/`. Create them if missing. Update one entry per incident with timestamps, symptom, redacted evidence, status, attempts, outcome, verification and any commit ID. Keep personal data, credentials and raw browser output out of these files and Git.
3. Check whether another contributor is already fixing the issue. Reproduce a confirmed failure safely with synthetic data, make the smallest relevant repair and run focused tests. For profile or import problems, start with `node --test scripts/local-folder-sync*.test.js scripts/local-profile-db.test.js scripts/local-profiles.test.js`. Record unresolved blockers and retry when new evidence or a useful next step appears. Flag decisions or manual steps the user needs to handle.
4. For a verified code fix under the authorized repair routine, review the exact diff and outgoing commits. Stage only the fix and relevant tests, commit and push to `origin/main`. Preserve others' work. Never force-push or include unrelated unpublished commits. Record the push result separately from a local fix. Local setup changes and monitoring records need no commit.
5. Monitoring does not authorize submitting applications, messaging anyone, bypassing sign-in or CAPTCHAs, overwriting profiles, changing access or deploying the site.

## Architecture reference

Before changing the Chrome side panel, content scripts, service worker, storage flow, message routing, Webpack configuration, or development scripts, read:

- `agent_sidepanel_architecture.md` — agent-oriented component boundaries, message journeys, state ownership, development/reload workflow, and known hazards.
- `docs/dual-use-architecture.md` — human-facing web/extension architecture overview.

Treat `manifest.json`, `package.json`, `webpack.config.js`, and current source code as authoritative when they differ from documentation.

## Standalone runtime and storage boundaries

- Standalone Free Job Apps has no application server or backend database. Do not restore server routes, JWT/credit flows, Stripe, remote application persistence, or production API coupling.
- `npm run start` runs Webpack Dev Server only, currently on port `3011`; it serves development assets and is not an application backend.
- The old SQL-shaped application API is intentionally retained in the browser. `client/router.js` calls the local handlers in `shared/`, `shared/queryDb.js` adapts their SQL-like queries to `client/table.js`, and `client/table.js` persists the emulated tables in IndexedDB (`FreeJobAppsDB`).
- IndexedDB is the durable source for SQL-shaped profile/application records. `chrome.storage.local` holds extension-wide records such as `userData` and `postData` that must be available to the side panel, service worker, and content scripts; profile values loaded from IndexedDB may therefore also be mirrored inside `chrome.storage.local.userData`.
- `localStorage` is only for small, disposable UI/helper state. The intended allowlist is `activeTab`, `postText`, `storageNotice`, and `tour` (with the durable dismissed value `"never"`). Do not put the OpenAI key, profile fields, templates, application history, PDFs/base64, synced-folder data, or other durable records in `localStorage`. Existing uses outside this narrow allowlist are migration debt, not architectural precedent.
- The OpenAI API key is a local profile field. Its durable SQL-shaped record is the `userinfo` row with `label = "openaikey"` in IndexedDB; React keeps a transient editing copy, and `chrome.storage.local.userData` mirrors the loaded value so the service worker can authorize direct OpenAI requests. Optional local-folder sync deliberately writes the key in plaintext to `free-job-apps-profile.json`. The key must never be sent to or stored by an app server because no app server exists.
