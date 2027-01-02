# Free Job Apps Workspace

In the extension, select **Workspace** next to the profile picker. You can also open the web app provided by a trusted workspace host.

## Start with a profile

- **Create a profile → This device** keeps the applicant and history in this browser. No sign-up is needed. Clearing browser storage or removing the extension can erase these records.
- **Sign in or register** creates or opens an account on the host you choose. Choose **Hosted** when creating a profile to share it across clients. Use the same host on each device. An account can own several profiles and receive access to others.
- **Import from extension** creates a separate local copy. Check contact information, resume text, PDFs and job descriptions before sharing. **Copy into extension** is an owner action that creates a new independent side-panel profile. It leaves the active profile alone. The original extension, its personal bot and folder sync still operate independently.
- **Copy to host** and **Make a local copy** copy the current records, including submission history. They leave the source in place. Historical edits, sharing grants, device preferences and API credentials stay behind.

In the extension, choose **Profile → Link side panel profile** for a local applicant. Select that same person in the side panel list. Each side panel profile can be linked once per computer. Under **Applications**, choose **Save to … in side panel** for a job with a public HTTPS posting. Check the description and notes for private information before copying. Search for the employer in the linked side panel profile to open the saved job. The active applicant stays selected and nothing is submitted.

The link stays in this browser. Repeated copies leave existing jobs unchanged. Use **Unlink side panel** to change the link or reconnect after renaming a profile. Saved copies remain available in both places.

Use one private browser profile per person. Everyone who can open this browser can open its local profiles. Signing out removes hosted copies and their local preferences. Local profiles remain. A hosted workspace saves readable data on the chosen server. Only use a host you trust.

## Install the hosted app and sign in

1. [Open Telegram](https://t.me/EasyJobAppsBot?start=web) and tap **Start** if prompted, or send `/web` in your private chat with **@EasyJobAppsBot**.
2. Tap **Sign in to Free Job Apps** in the newest reply. The workspace opens in the browser that handles the link. Check the name shown before editing. Only use your own link. It works once for up to two minutes. Never share it.
3. To use another screen or stay in an [installed copy](https://app.easyjobapps.com/workspace/#install), choose **Use a code on this device instead** in the [workspace](https://app.easyjobapps.com/workspace/). In the bot, tap **Open app**, tap your name, then **Sign in on another device → Show code**. Enter it only on **app.easyjobapps.com** within two minutes. A new link or code replaces the previous one.
4. Create or accept a profile in Telegram first if you’re new to the beta. The web app uses the same profiles and permissions and requires internet access. Wait for changes to sync before closing the tab. Reopen the [workspace](https://app.easyjobapps.com/workspace/) in the same browser to pick up your saved profiles and drafts. The browser remembers you for up to 30 days. If an open tab times out after an hour, choose **Continue in this browser**.

Use **Sign out** before sharing your device. To sign out all remembered browsers and cancel unused links and codes, send `/forget_browsers` in your private bot chat. This leaves the Mini App signed in. Clearing cookies, changing permissions or switching browsers can require a fresh sign-in. The browser and the installed app may use separate cookie stores. It does not import the offline editor or extension automatically. The QR only opens the bot. It does not include a code or grant access.

## Open a hosted workspace in Telegram

Start the host’s bot in a private chat and tap **Open app**. In the pilot you can also send `/open` and tap **Open Free Job Apps** in the reply. The private pilot uses [@EasyJobAppsBot](https://t.me/EasyJobAppsBot). Use a fresh Telegram launch for automatic sign-in inside Telegram. Use **Continue with Telegram** to get back to the sign-in screen if you close it. Use a separate account for each person, even when you share a profile.

| Your situation | What to do |
|---|---|
| You have a separate password-based workspace | Link that account first. Select the hosted profile, choose **Sharing → Link my Telegram** and enter the private five-minute code in **Link code** in the Mini App. Never send this code to someone else or paste it into chat. Enable other existing profiles separately. |
| Someone invited you | Open their private link or scan the QR code. If Telegram asks, tap **Start**. Tap **Open invitation**, then **Accept** if you know the sender. You get your own account and access to that profile. |
| You’re new and the host has approved your Telegram ID | Choose an account name and tap **Create account**. Choose **Create a profile** to add an applicant. |
| You’ve already connected | **Open app** signs you in automatically and displays the profiles enabled for this Telegram account. |

The approved operator can send `/practice` to the bot for a separate exercise with a fictional application. It has no access to saved applicants. A workspace invitation alone does not grant practice access.

Launches are single use. After a failed attempt, sign-out or expired session, reopen the Mini App from the bot. Keep it open until your edits sync. Telegram sessions last up to an hour and end on a host restart. The Mini App keeps its workspace state in memory. Synced records persist on the host and downloaded files remain on the device.

## Work with another person

**Use the applicant as the profile owner.** A manager can handle applications on their behalf. One account can own multiple profiles and manage others.

1. In the private Telegram beta, select the applicant and choose **Sharing → Invite a manager**.
2. Send the link privately or let your manager scan the QR code. Both contain the same invitation. The first person to accept within ten minutes gets manager access. Anyone who receives a forwarded copy could use it first. Use **Cancel invitation** in Sharing if it goes to the wrong person.
3. Open **Sharing → Manage access** to revoke access later. The ten minutes apply only to accepting the invitation. Revoking access cannot remove downloaded copies.

A manager can read the profile and earlier versions, download documents, edit information, schedule drafts and answer assigned questions. This invitation gives them no permission to submit or record a submission. The applicant can [include those schedules in Auto-apply](#job-boards-in-telegram) without changing the manager’s permissions.

**Ownership changes still require approval.** Choose **Invite the applicant** only to transfer ownership and stay on as a manager. For this and older two-step invitations, the recipient enters the code in **Join a profile** or **Use an invitation or link an existing account**. Compare the confirmation code through a separate trusted conversation before choosing **Approve link**. Complete both steps within ten minutes.

Where enabled, choose **Sharing → Invite someone** for a viewer or manager, including a manager who needs permission to start and record submissions. The recipient signs in on the same host and uses **Join a profile** with the regular invitation field. This code grants access on first use and expires after 48 hours. Share it privately.

| Action | Owner | Manager | Viewer |
|---|---|---|---|
| Read applicant records and earlier versions | Yes | Yes | Yes |
| Edit shared applicant details, skills and PDFs | Yes | Yes | No |
| Edit jobs and prepare drafts | Yes | Unassigned jobs or their own assignments | No |
| Read job questions and answers | Yes | Assigned jobs only | No |
| Start a handoff and record a submission | Yes | If granted and handling the job | No |
| Manage access, transfer ownership or delete the profile | Yes | No | No |

On a password-enabled host, **Transfer ownership** creates a regular code that gives the recipient ownership when claimed. You immediately lose access. Other managers and viewers keep their permissions. Use the Telegram **Invite the applicant** option above if you want to stay on as a manager.

Use **Sharing → Manage access → Revoke** to remove a member. This cancels pending invitations and returns that manager’s jobs to the owner. To change roles, revoke the old grant and invite the person again. Revoking access cannot recall copies or undo a download. A disconnected browser can still display cached information until it reconnects.

For an account with a password, **Disconnect this profile** stops your Telegram access and alerts for that profile. Use the web app or extension to enable it again. **Unlink Telegram from account** there ends all of your account’s Telegram sessions. Telegram-only accounts must keep their sign-in method and can mute alerts instead.

## Decide who answers

In **Applications**, save a job. The owner can use **Assign manager** to select who handles that specific application, including the owner. A manager who adds a job handles it automatically. For an unassigned job started by the owner, the only manager is selected by default. With multiple managers, the owner handles it until someone is assigned. Reassigning a job gives the new manager access to the job’s previous answers.

Choose **Ask a question** and check the topic. Auto-detection uses the wording, so choose a specific topic when the recipient matters.

| Topic or update | Who gets it |
|---|---|
| Work history, eligibility, salary or personal details | Applicant by default, or their chosen manager for employer questions |
| Resume choice, application decisions, review, browser problems or an unrecognized topic | Person handling that job |
| Interview invitation | Both |

Open **Applications → Questions** to answer or choose **Ask** followed by the other person’s name to pass it over. Only the current recipient can reply. Only the owner and assigned manager can read the conversation. Keep private answers out of shared job notes and **Documents**.

**Let a manager answer for you.** In **Questions → Personal questions**, choose **Let [name] answer**. Your open personal questions and future employer questions for jobs that person handles go to them. **Answer myself** brings outstanding automatically delegated questions back to you. Use **Ask** for a single handoff. Refresh `/questions` after a change. The manager’s answers can fill matching fields on that application. Team decisions and requests for help stay in the workspace. Managers cannot save reusable answers for you. This setting leaves Auto-apply, alerts and submission permissions unchanged.

On supported Greenhouse forms, the worker fills the application date at delivery when the form asks for today’s date in MM/DD/YY. An older date question can remain visible until the eligible scheduled draft joins the delivery queue. Personal start dates still need a real answer.

An open question holds that job while other jobs continue. Fill in the answers you know and choose **Save answers**. After the last required reply, Auto-apply can resume an eligible application without a separate review. If a form asks again, check the requested format or choices and reply to the new question. Use **Update team** to flag a problem, request help, report an interview or skip a job. **Resume application** reopens unanswered questions.

Only the owner can choose **Reuse** for a personal answer. Check the scope beside it. Equivalent wording can match across employers for recognized topics. Work authorization and sponsorship also depend on the country. Other answers may require the same wording or apply only to that job. The assigned manager can read the resulting answer. **Questions → Saved answers → Stop reusing** prevents future reuse and keeps past replies. Ownership changes clear the reusable answers.

### Update your profile in Telegram

Send `/profile` in your private chat with [@EasyJobAppsBot](https://t.me/EasyJobAppsBot) for help. Chat edits apply when you have one linked profile you own. If you manage another person’s profile or need to choose between profiles, open the Mini App and select the applicant first.

**Telegram receives every message and file you send, even if you cancel.** To keep a document out of chat, add it in **Profile** in the Mini App. People with profile access can read saved documents.

| What you want to do | What to send in the private chat |
|---|---|
| Replace your bio | `Update my bio to I write technical guides for schools.` |
| Keep your bio and add a detail | `Add to my bio: I also train new editors.` |
| Save a company’s board | `Save this job board https://jobs.ashbyhq.com/example` using the company’s public board URL |

For each text change, check the bot’s reply and tap its save command within 10 minutes. Send `/cancel_edit` to discard it. Saving a board leaves scheduling up to you.

**Add a résumé.** Attach one PDF up to 6 MiB as a new document without a caption. Send `/save_resume` within 10 minutes to add it, or `/cancel_resume` to cancel. Check `/resume_status`, then open **Profile** and tap **Sync now**. The new PDF keeps your earlier files and application settings intact.

### Telegram alerts and AI chat

Send a new message directly to [@EasyJobAppsBot](https://t.me/EasyJobAppsBot). Use `/status` for your searches and alerts, `/questions` for outstanding questions, or `/open` for the Mini App. These commands work without an AI provider. Use `/chat` to check the AI setting. A greeting alone doesn’t show whether the provider is responding.

To check your submission summary interval, send `/checkins`. For example, send “check in with me every five applications” and use the save command to confirm. Choose 5, 10 or 20. The interval changes your in-app progress summary. Alerts and automatic submissions have separate settings.

**Each person controls their own alerts.** New Telegram beta profiles start with the owner’s alerts on. In **Sharing**, choose **Turn on bot alerts** or **Mute bot alerts** for the selected profile. Turning alerts on also queues notices for open questions assigned to you. If a notification is delayed, you can still open **Questions** or send `/questions`. Muting alerts leaves Auto-apply unchanged. Messages already in flight may arrive.

Telegram can see the alert and your reply. Some alerts include a short employer question or answer buttons. Use the workspace for sensitive answers. Match alerts point to **Job boards**, and submission updates point to **Applications**.

**Answer the right question.** Check the applicant and job in `/questions`, then use **Reply** while the question is open and assigned to you. For a single question, reply with your answer. For a numbered list, reply with a number and answer, like `2. Monday`. You can also send `/answer CODE your answer` with the reference from the alert. If the list changes, send `/questions` again. Answers to these requests stay out of AI chat.

**Talk to the bot.** Ask “What’s good?” or “Show my matches” to check your latest saved searches. Try “Find me remote developer jobs” to filter those results. Pay may be unavailable. “What do you know about me?” reads your linked profile. “Remember that I mentor students” previews a bio addition before saving. Managers can read saved bios. The bot keeps account lookups separate from AI history.

**AI chat is optional.** Open **Sharing → Telegram AI** and enter your OpenAI-compatible provider’s public HTTPS base URL ending in `/v1`, model ID and personal API key. Review the provider and charges before choosing **Connect AI chat**. Keep the key out of chat. The host stores it encrypted and uses it for your Telegram account across profiles. Other profile members cannot access it.

For tailored advice, say “Use my profile” to preview the exact summary from your own bio and skills and see your provider’s hostname. You have five minutes to approve that preview. Future AI questions will include this text until you stop, the summary changes or the connection is replaced. No PDFs, login details or application replies are attached. You can stop by saying “Stop using my bio”.

Send an ordinary message to ask your provider a question. The provider receives that message and up to three recent exchanges. The bot keeps stored data out of AI requests by default. Telegram receives the conversation. The host clears temporary chat context after 30 minutes of inactivity. Clearing that context does not erase messages already delivered to Telegram or a provider.

| Bot command | Action |
|---|---|
| `/today` | See outstanding tasks, scheduled searches and saved matches. |
| `/matches` | See recent matches. Tap a draft command beside a supported result to prepare it for review. |
| `/me` | Read your own synced bio, skills and PDF count without sending them to AI. |
| `/personalize` | Review a career summary for optional use with your provider. |
| `/personalize_off` | Stop including the summary and clear the personalized AI conversation on the host. |
| `/alerts` | Check alert settings. |
| `/alerts_on` | Turn on your alerts across linked profiles. |
| `/alerts_off` | Mute your alerts across linked profiles. |
| `/questions` | See open questions assigned to you. Long lists appear in batches. |
| `/status` or `/autoapply` | Check active searches, your alerts, open questions and setup needs. |
| `/enable_auto` | Turn on your alerts and Auto-apply for the one linked profile you own. Include current supported manager schedules and see how many searches can apply. |
| `/auto_off` | Return to Draft mode. Your alerts stay as they are. |
| `/clear` | Clear recent AI chat context. |
| `/chat_off` | Disconnect your AI provider and clear recent context. |

## Share without an account server

On a device-only profile, choose **Sharing → Pair a device**. Choose a permission and give the private code to one trusted recipient. They choose **Join a profile** on their own device. This code carries an ongoing pairing secret. Make a different code for each device. If a code is copied, revoke that pairing and make a new one.

**Direct exchange** works when both devices are reachable. On each device open **Sharing → Connect directly**. Create an offer on one device, paste it on the other, create an answer there and return the answer to the first device. Keep both tabs open. After disconnection, exchange a new offer and answer using the same pairing. This uses WebRTC without an outside discovery or relay service. Direct connections can expose network addresses to the other device. Some networks require a relay.

**Different schedules** work with an optional encrypted mailbox. Enter the relay address and mailbox creation code when creating the pairing. Both parties approve the relay. Each device uploads its own edits when the app is open and takes new messages when it comes online. They can use different hours. The relay stores encrypted packets and sees traffic timing and sizes. The two browsers hold the decryption secret. The owner forwards changes between separate pairings when online. The mailbox expires after 30 inactive days. Make a new pairing if it expires. Revoke a device to stop exchanging changes. If the relay is offline, keep the app available to finish mailbox cleanup.

### Apply from either paired computer in Chrome

This feature works in the extension’s **Workspace** for supported public Recruitee openings. The applicant and a directly paired manager can each run it with Chrome open and the side panel closed. The other computer can be offline. Jim and the optional mailbox have no role in sending these applications.

1. The applicant saves their name, email and career history or résumé PDF in a device profile. New permissions default to tailoring on the applying computer. The saved PDF is the fallback if no suitable match can be printed. For a second computer, pair a **Manager** with permission to start and record submissions. Leave the relay blank.
2. The manager uses **Work → Name this browser**. Connect directly to share that name with the applicant.
3. The applicant chooses **Set up Auto-apply** on a saved Recruitee posting. **All supported Recruitee employers** lets the same title filter work across companies. Leave the filter blank for all job titles or choose a single employer and title. Choose a résumé and any paired manager. **Enable and apply** queues the first job and asks Chrome for site access once. Existing single-employer settings take priority.
4. Sync directly again. On the manager’s computer choose **Applications → Enable on this computer** and allow Chrome access to the selected sites. Each computer can now apply to matching jobs saved with Auto-apply selected. To save only, clear the checkbox or enter **Draft** in Stage. Existing drafts stay drafts until you queue them.

Check **Applications** for missing details or a changed form. Paired computers process saved jobs with Chrome running. Hosted discovery schedules and Telegram questions are separate. When an employer response is missing, check for a receipt before trying again.

**Company settings.** In **Applications → Background Auto-apply**, the applicant can pause a Recruitee employer or limit how often to apply. Sync to share changes and receipts. Offline computers can exceed a shared limit before their next sync.

**Sync before switching computers.** Each device checks the attempts and receipts it knows about. Two offline copies can still send the same application before they sync. **Pause here** affects just this computer. **Stop for everyone** takes effect on the other computer once you sync. To remove a manager, use **Revoke device → Deliver stop** and connect directly. Wait for confirmation. The other device can still send until it receives the stop. It returns its delivery history on removal.

## Day-to-day use

**Home** shows today's submissions, the next scheduled search when available and the first question waiting for you. Answer there or open **Questions** for the full list. Choose **Submitted** or **Open jobs** to filter **Applications**. Tap a job for its details. Tap your name in the top corner to change applicants, open **Sharing** or reach **Work** and **Sync history**.

**Paste a job link** on Home or in Job boards in the hosted app. Check the applicant’s name before tapping Apply. A matching Recruitee job can go out immediately if Auto-apply covers that 12-hour search and you can submit. Older Telegram-only rules still cover Telegram only. Use **Save only** to keep a new link out of automatic delivery or **Preview** to inspect it first. Workday uses scheduled searches. If delivery is uncertain, check the existing job before trying again.

Use **Work** to connect browsers or choose an AI provider separately for each browser and profile. Job review requests wait for approval on the other browser. Drafting shows the destination and text before sending. Keys entered in **Work** stay on the device. The optional Telegram AI connection uses a separate key on the host.

- **Applications** shows each saved job’s stage and any recorded submission date. In **Check in every**, profile owners can choose **5**, **10** or **20** submissions and tap **Save**. The default is 20. Each full group of distinct submitted jobs gets a summary here. Changing the interval regroups existing records for this profile and leaves the application schedule and Telegram alerts alone. Drafts and repeated receipts for the same job do not add to the count. Update the stage when you hear from an employer.
- **Check posting for questions** appears on supported public Greenhouse and Storyblok postings when enabled by the host. After confirmation, the host reads the public listing using its board and job number. It sends no applicant data or answers. The check routes selected required questions and skips duplicates, common contact fields and sensitive declarations. Always review the employer’s full form yourself.
- **Create hosted draft PDF** prints a worksheet without visiting an employer. A draft containing answers is a private download. Other drafts go to the profile’s shared **Documents**. Download private drafts only on a trusted device.
- **Review for submission** checks the destination before offering a link. Opening the link shares your visit with the employer. For manual applications, finish on the employer’s site, then choose **Record submission** to log what you did. The original side panel has separate automation controls.

### Job boards in Telegram

**New Telegram beta profiles start with Auto-apply on.** It can send eligible existing and future matches from supported Ashby, Greenhouse, Workday and Recruitee searches. In **Job boards**, choose **Auto-apply** to turn it back on. For **Individual settings**, choose **Enable Auto-apply for my searches**. Check the count of searches set to apply and each board’s status. Only a confirmed submission gets a receipt.

**If a manager scheduled drafts**, the owner can include the current supported schedules together. In **Job boards**, choose **Include current manager searches** if Auto-apply is already on. Turning on profile Auto-apply also includes those schedules. To turn on your private alerts at the same time, choose **Enable Auto-apply and Telegram alerts** when offered, or send `/enable_auto` if you own one linked profile. You can leave alerts muted by choosing Auto-apply alone.

The manager keeps the same permissions. A new or changed schedule from a draft-only manager prepares drafts until you include the current schedules again. Paused boards stay paused. A search-only site still needs a supported application form.

Employers receive contact details, relevant answers and a résumé tailored from your current **Career history**. Your latest general résumé PDF is the fallback. An older rule keeps its original limits, such as an exact job title and location, a fixed PDF, a link preference or an end date. Check each board’s status to see which settings apply.

- **Hold a company.** Open **Applications → Jobs → Company holds & limits** or open a saved job and choose **Don’t auto-apply** for that employer. Searches continue. The hold covers boards with the same employer identifier. Add separate entries for different identifiers. When the private browser is available, **Review and apply once** can submit a single held Greenhouse or Ashby job without lifting the hold.
- **Limit applications per company.** Choose **Set default limit** and enter a number of applications and days. Each employer gets its own rolling window. Recorded manual submissions and unconfirmed sends count toward the limit. You can set a different limit on an individual company. Clear both numbers on that company to use the default again.
- **Pause one board.** Choose **Pause Auto-apply** to keep searching without sending through that board. Resuming the board preserves company holds and limits. Editing a schedule leaves a paused board paused.
- **Skip a job.** Open the job in **Applications → Update team → Skip application**. To save a new link without applying, choose **Save only** in the app or include **Draft** in Telegram. For a queued Ashby or Greenhouse application, **Stop Auto-apply for this job** keeps it out of future scheduled delivery even if the schedule changes.
- **Stop automatic submissions for this profile.** Choose **Save drafts only** or send `/auto_off`. Saved jobs stay in Applications. This does not withdraw anything an employer already received.

1. **Already have a link?** Send a public posting directly to the [bot](https://t.me/EasyJobAppsBot). Add “Apply for Alex” to choose a profile. If you leave out the name, the bot uses your only linked applicant or shows buttons for the available profiles. Tap once within 15 minutes. A matching Recruitee link can trigger an immediate application when Auto-apply covers that 12-hour search and you can submit. Existing direct-link preferences still apply. Include “Draft” with the link to save it only. Forwarding a message opens a preview. **/drafts** shows recent results even with alerts off.
   - **Missing information?** Reply to the original question or send **/questions**. For a numbered list, send **/answer** on the first line of one message followed by an answer on each line, in order. If the questions changed, get a new list. For multiple applicants or hidden questions, answer individually. A reply applies to that job unless you explicitly ask to remember a personal answer.
2. **Looking for openings?** Under **Job boards**, tap **+ Add board** and save a company careers page. Supported Workday, Greenhouse, Lever, Ashby and Recruitee pages have **Check for jobs**. Use a company’s Workday careers homepage without the individual job path. Workday receives your search words. Other sites are bookmarks.
   - Manual and scheduled checks share public listings across profiles. A fresh scan of the same board or filtered search starts at least two hours after the previous one. Similar filters can share results. A different role may need a separate scan on sites that only return filtered results.
   - Manual previews show up to 30 matches. Scheduled preparation and ongoing Recruitee delivery can use all matches returned by the reader. Workday checks up to three pages of 20 listings. A partial scan can miss openings. If a check fails, look for the last saved results and the automatic retry time when available.
3. **Schedule a search.** New schedules start with two daily scans. You can change the times, or clear the second time to scan once a day. Keep scans at least two hours apart, including overnight. By default, eligible applications go out after each scan. To wait, choose a delivery time. The app uses its next occurrence, even overnight. Use job keywords only. People with access to the profile can see the boards and filters.
   - **Ashby, Greenhouse and Workday.** Choose **Set daily schedule**. Every keyword must match. You can list acceptable locations separated by commas, such as `Remote, Boston`. Choose your time zone and scan times, then **Save daily schedule**. Workday also needs your [private login](#workday-auto-apply-in-telegram).
   - **Existing Ashby and Greenhouse drafts.** A later scheduled match can pick up an eligible draft created by a previous scheduled search or its initial preview. Pasting a link alone does not start immediate delivery on these sites. Missing answers appear in **Questions**. Check **Applications** for a verification request or receipt.
   - **Recruitee.** Enter keywords and choose **Check every 12 hours** or **Set daily schedule**. A blank filter scans only. A missed submission can go out when the host reconnects. Supported forms can resume after a phone answer. Other employer questions may require finishing on the site. The current Recruitee integration in both the host and Chrome stops sending on February 10, 2027 UTC.
   - **Drafts and searches.** Lever supports searches and preparation. Finish Lever applications on the employer’s site. With **Save drafts only** selected, the owner or a manager can choose **Schedule drafts** on supported boards to save matching jobs in **Applications**.
   - **Change a schedule.** Use **Edit schedule** or **Edit draft schedule** to change your search. Stop the current schedule before switching between draft preparation and scan-only checks. Jobs already saved stay in **Applications**.
4. **Who handles the application?** Open **Applications** to see the assigned reviewer. If you have one manager, you can ask them to prepare the application there. If you have several, use **Assign manager** first. Use **Questions** for missing details. Auto-apply can resume after your last required answer. Use **Record submission** only when the employer confirms receipt.
5. **Check progress.** Choose **Refresh results** in Job boards or send `/autoapply` for status and `/questions` for unanswered items. A connected owner with alerts and Auto-apply on can receive a daily count of open drafts. Alerts may include a short question. Telegram can see anything you send in chat.

**If a job is blocked**, check **Job boards** for the reason and **Applications** for a receipt. Verification and unsupported forms may require your help. If the outcome is uncertain, check with the employer before trying again.

**Private logins.** Each owner can choose **Manage** beside a board to save, replace or clear a username and password. Use only the exact official site. Never put passwords or private sign-in URLs into chat, job links or profile notes. The host can decrypt saved logins. Managers cannot read them. They stay out of shared history and exports. Scans use only public listings. Saving a login does not sign you in. Transferring ownership clears saved logins, watches and Auto-apply permission.

### Workday Auto-apply in Telegram

Workday uses the profile’s Auto-apply setting. Jim can sign in and submit eligible matches, including existing drafts covered by your search. **Workday may save fields as soon as it receives them, even if submission stops.**

1. In **Profile**, check your first and last names and contact details. Your email should match your Workday login. Save your career history or a general résumé PDF and sync.
2. In **Job boards**, choose **Manage** on the employer’s exact Workday site to save your private login.
3. Choose **Set daily schedule** and save the search, locations and times. If you already have a supported daily schedule, check its status. A board with scan-only checks needs a daily application schedule before it can submit.

For supported questions, reply in Telegram or open **Questions**. Jim can resume the same job after the final answer. Verification, personal attestations and unsupported forms may require your help. Use **Pause Auto-apply** on the board to stop sending to that employer.

### Sync and history

The extension and standalone offline editor keep a local change log in IndexedDB. Open the offline editor online once before working offline. The Telegram workspace and its installed web app require a connection. With the workspace open, sync runs after edits, on reconnect and about every 30 seconds. Use **Sync now** to refresh immediately. Different fields combine and edits to the same field use the newest edit time, with a deterministic tie breaker. Device clocks should be accurate. Changes over five minutes ahead are rejected until the clock catches up. A removal blocks old offline edits from restoring that item.

**Sync history** identifies authors and devices. Restoring an old field, job or document creates a new edit. Replace a PDF with the same file name to retain earlier versions. Submission records are permanent while the profile exists. The same posting URL gives independent applicants' copies of that job a consistent identifier within a profile. Conflicting submissions are flagged for review. Different links to the same posting can still look like different jobs.

## Hosting choices

The extension and device pairing work without a hosted account. For shared accounts, use a compatible companion host. A loopback host is suitable for a local trial. A remote Mini App requires HTTPS, a verified Telegram launch and the host’s approval or invitation policy. A private operator can keep password registration closed and allow invited Telegram users to request access. Browser drafts, public posting reads and bot delivery can be enabled independently. Bot delivery also needs a running sender.

Keep credentials, account storage and Telegram launch data out of published assets, caches and logs. Serve the editor with its matching modules and service worker. Only static editor files are eligible for offline caching. The Mini App does not register the offline worker. A standalone installation may omit the pilot’s practice page entirely.

## Local verification

Run `npm test` for unit tests and `npm run package` to assemble the extension. The optional browser checks use a local Playwright installation, a disposable Chromium binary and an isolated copy of the companion host.

```sh
export FJA_HOST_DIR=/path/to/workspace-host
export FJA_PLAYWRIGHT=/path/to/playwright-core/index.mjs
export FJA_CHROME=/path/to/chromium
node scripts/workspace-smoke.mjs
node scripts/workspace-extension-smoke.mjs
node scripts/workspace-team-smoke.mjs
```

The team check uses fictional Telegram identities and a temporary loopback host. It covers automatic sign-in, the private beta gate, one-use manager links and QR codes, consent, older invitations, alerts, handoff, answer reuse, mobile layout, volatile storage and revocation without messaging real people or contacting employers.
