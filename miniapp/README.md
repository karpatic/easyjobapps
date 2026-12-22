# Free Job Apps Mini App

This is a working local preview with a sample profile for Maya Chen. Open the built `offline.html` in a modern browser. Tap the initials to create a separate profile or choose **Transfer** to bring in your own data. No bot, API key, sign-in or network connection is needed for the offline preview.

## Try a task

Choose **Check job fit** or **Draft cover letter**. Review the current job, the example one-time price and the selected resume. Close the sheet to cancel or choose **Run preview for free**. The comparison looks at words in the posting and your experience. The letter uses a local template with prompts for missing details. Review it in the editor before saving.

The 5 and 10 Star amounts in `workspace.js` are examples. No purchase, AI request or application submission occurs. Tracking, editing and file transfers are free. The Telegram chat already in the extension remains a separate feature with its own setup.

## Move a profile

1. Save edits in Chrome. In the matching extension build, open **Settings → Local Folder → Download profile for Telegram Mini App**. Avoid the regular folder backup for this purpose. That backup can include the OpenAI key in plain text.
2. Keep the downloaded JSON private. It includes the profile name, bio, supported preferences and AI notes, resume and letter templates, and current job. The transfer excludes saved keys, local server configuration, bot credentials, chat history and PDFs. Check free text and links yourself. Pattern checks can miss secrets.
3. On the other device, open **Transfer → Choose profile file**, review the name and counts and choose **Add as new profile**. The file limit is 2 MiB. Import creates a separate local copy.
4. To go back, use **Transfer → Review export**. Choose whether to include the current job, link and any resume or letter drafts saved with it. Choose **Jobs → Make current** first to change jobs. Open **Review all file contents** to inspect the outgoing fields, including notes and template details, then choose **Download profile**. Job stages and additional jobs stay on the original device. Leaving out the job keeps your saved documents and clears the current job in the destination Chrome profile on import.
5. Put `free-job-apps-profile.json` in its own empty folder. In Chrome choose **New** to create a fresh destination profile. Under **Settings → Local Folder**, enable the controls with **Export Data** if needed. Choose the folder and use the down arrow to import. Import replaces the active bio, settings, templates and job. The destination keeps its name and saved keys. Review its preferences before using it. Keep this folder private, especially if you later enable normal folder exports.

Edits are stored in IndexedDB for this browser and origin. Profiles share the same browser storage and offer no protection from another person using the same browser. Clearing site data can remove them. When storage is unavailable the app shows a warning and keeps changes only in memory. Transfers are manual snapshots. Using your own private synced folder to move the file still requires importing it at the other end.

## Build

From the repository root or the extracted Mini App SOURCE folder, use Node 22 and run

```sh
npm ci
npm run build:miniapp
node --test scripts/miniapp-workspace.test.js
```

The build creates two standalone pages in `packages/miniapp/`. Each has its own bundled code and styles. The source HTML in this directory is a build template. The full repository also includes adapter and extension tests. Run those with `node --test scripts/miniapp*.test.js`.

- `offline.html` has no remote scripts.
- `index.html` loads the official [Telegram Mini Apps SDK](https://core.telegram.org/bots/webapps#initializing-mini-apps). It signals readiness, requests the expanded view and supports theme changes and the Back button. It does not read Telegram user details or poll the bot.

For a later Telegram trial, serve just the built `index.html` at a dedicated HTTPS origin under your control. Configure it as the Main Mini App in BotFather. Use sample data and check file handling in the actual Telegram clients. This build does not publish anything, change any bot or add scripts to the Chrome extension. Keep the corresponding source and license available to recipients.

## Before accepting real payments

A separate trusted service would need to validate Telegram launch data, hold credentials and quote a fixed price per task. For digital services inside Telegram, use [Telegram Stars](https://core.telegram.org/bots/payments-stars). Check the buyer, order and price at checkout. Deliver only after a verified successful payment and deduplicate by the Telegram charge ID. A retry should recover the same result without another invoice. Support refunds for undelivered tasks. The current preview has no payment endpoints, shared bot, hosted AI or automatic cloud storage.
