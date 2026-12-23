# Free Job Apps Workspace

In the extension, select **Workspace** next to the profile picker. You can also open the web app provided by a trusted workspace host.

## Start with a profile

- **Create a profile → This device** keeps the applicant and history in this browser. No sign-up is needed. Clearing browser storage or removing the extension can erase these records.
- **Sign in or register** creates or opens an account on the host you choose. Choose **Hosted** when creating a profile to share it across clients. Use the same host on each device. An account can own several profiles and receive access to others.
- **Import from extension** creates a separate local copy. Check contact information, resume text, PDFs and job descriptions before sharing. **Copy into extension** is an owner action that creates a new independent side-panel profile. It leaves the active profile alone. The original extension, its personal bot and folder sync still operate independently.
- **Copy to host** and **Make a local copy** copy the current records, including submission history. They leave the source in place. Historical edits, sharing grants, device preferences and API credentials stay behind.

Use one private browser profile per person. Everyone who can open this browser can open its local profiles. Signing out removes hosted copies and their local preferences. Local profiles remain. A hosted workspace saves readable data on the chosen server. Only use a host you trust.

## Work with another person

Choose **Sharing → Invite someone** on a hosted profile. Give the code privately to the recipient. They sign in on the same host and select **Join a profile**. The invitation works once and expires after 48 hours. Use **Manage access** to cancel pending invitations or revoke a member. To change a role, revoke the old grant and invite the person again.

| Action | Owner | Manager | Viewer |
|---|---|---|---|
| Read applicant records and earlier versions | Yes | Yes | Yes |
| Edit details, jobs, skills and PDFs | Yes | Yes | No |
| Prepare drafts or request a browser review | Yes | Yes | No |
| Start and record a submission in Workspace | Yes | If granted | No |
| Manage access, transfer ownership or delete the profile | Yes | No | No |

**Transfer ownership** creates a code that gives the recipient ownership when claimed. You immediately lose access. Other managers and viewers keep their permissions. Revoking access cannot recall copies or undo a download. A disconnected browser can still display cached information until it reconnects.

For Telegram, first link the account from a web or extension login. Choose **Link Telegram**, open the same bot’s Mini App and paste the five-minute code into the app. Do not send it to the chat. On future launches leave the field blank. A fresh signed launch is required each time. The host must have enabled and approved your Telegram ID. Keep the Mini App open until edits sync. Its temporary session and drafts use memory only.

## Share without an account server

On a device-only profile, choose **Sharing → Pair a device**. Choose a permission and give the private code to one trusted recipient. They choose **Join a profile** on their own device. This code carries an ongoing pairing secret. Make a different code for each device. If a code is copied, revoke that pairing and make a new one.

**Direct exchange** works when both devices are reachable. On each device open **Sharing → Connect directly**. Create an offer on one device, paste it on the other, create an answer there and return the answer to the first device. Keep both tabs open. After disconnection, exchange a new offer and answer using the same pairing. This uses WebRTC without an outside discovery or relay service. Direct connections can expose network addresses to the other device. Some networks require a relay.

**Different schedules** work with an optional encrypted mailbox. Enter the relay address and mailbox creation code when creating the pairing. Both parties approve the relay. Each device uploads its own edits when the app is open and takes new messages when it comes online. They can use different hours. The relay stores encrypted packets and sees traffic timing and sizes. The two browsers hold the decryption secret. The owner forwards changes between separate pairings when online. The mailbox expires after 30 inactive days. Make a new pairing if it expires. Revoke a device to stop exchanging changes. If the relay is offline, keep the app available to finish mailbox cleanup.

## Day-to-day use

Use **Applications** to save a posting. Use **Work** to connect browsers or choose an AI provider separately for each browser and profile. Job review requests wait for approval on the other browser. Drafting shows the destination and text before sending. API keys stay on the device. A server with browser drafting enabled can print a job worksheet from the current profile. It does not visit an employer. **Review for submission** checks the destination and opens a handoff. You finish the form yourself and choose **Record submission** afterward. Workspace never submits a job automatically. The original side panel has separate automation controls.

The extension and web editor keep a local change log in IndexedDB. Open the web app online once before working offline. With the workspace open, sync runs after edits, on reconnect and about every 30 seconds. Use **Sync now** to refresh immediately. Different fields combine and edits to the same field use the newest edit time, with a deterministic tie breaker. Device clocks should be accurate. Changes over five minutes ahead are rejected until the clock catches up. A removal blocks old offline edits from restoring that item.

**Sync history** identifies authors and devices. Restoring an old field, job or document creates a new edit. Replace a PDF with the same file name to retain earlier versions. Submission records are permanent while the profile exists. The same posting URL gives independent applicants' copies of that job a consistent identifier within a profile. Conflicting submissions are flagged for review. Different links to the same posting can still look like different jobs.

## Local verification

Run `npm test` for unit tests and `npm run package` to assemble the extension. The optional browser checks use a local Playwright installation, a disposable Chromium binary and an isolated copy of the companion host.

```sh
export FJA_HOST_DIR=/path/to/workspace-host
export FJA_PLAYWRIGHT=/path/to/playwright-core/index.mjs
export FJA_CHROME=/path/to/chromium
node scripts/workspace-smoke.mjs
node scripts/workspace-extension-smoke.mjs
```
