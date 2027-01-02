# Free Job Apps

Free Job Apps can search employer boards, tailor a résumé and submit eligible applications from the [hosted workspace](https://app.easyjobapps.com/workspace/). The private beta works in Telegram, a browser or an installed web app. The standalone Chrome extension can also load job descriptions, draft résumés and cover letters, generate PDFs locally and fill supported forms. Coverage varies by employer.

**On LinkedIn, Apply can submit a real application after a 20-second delay, even when Continuous Mode is off.** Try Manually Load with a sample job first. Review everything the AI writes and verify attachments yourself.

## Sign in on the web or install the app

[Sign in with Telegram](https://t.me/EasyJobAppsBot?start=web). Tap **Start** if asked, then **Sign in to Free Job Apps** in the bot’s latest reply. If you’re already in the chat, send `/web`. Each private link works once for up to two minutes. Never share it.

To sign in on a different device or in an [installed copy](https://app.easyjobapps.com/workspace/#install), choose **Use a code on this device instead** in the [workspace](https://app.easyjobapps.com/workspace/). In the bot, tap **Open app**, tap your name, then choose **Sign in on another device → Show code**.

The private beta requires an existing linked Telegram profile and internet access. The browser uses the same profiles and permissions. Your browser can remember a Telegram sign-in for up to 30 days. Sign out on shared devices. Send `/forget_browsers` to the bot to disconnect all remembered browsers. The offline editor and extension keep their separate data.

## Private Telegram beta

In **Profile → Career history**, keep work, projects, education, awards and languages in one place. Add one accomplishment per line. People with access to this profile can read the notes. Notes stay out of tailored PDFs.

**New Telegram beta profiles start with Auto-apply and owner alerts on.** Add a scheduled search in **Job boards**. Check **Home** or send `/status` to see how many searches can apply. A search can find jobs even when the employer’s form needs your help. Check **Applications** for submission receipts.

**If a manager set up your searches**, send `/enable_auto` from your own private bot chat to include current supported schedules and turn on your alerts. This command works when you own one linked profile. You can also select the applicant in **Job boards** and choose **Enable Auto-apply for my searches** or **Include current manager searches**. Your manager keeps the same permissions. New or changed schedules from a draft-only manager stay in draft mode until you include them. Existing pauses, narrower rules and fixed PDFs stay in place.

**What employers receive.** Auto-apply sends your contact details, relevant answers and a résumé. It uses the job title and description to select entries from your current career history, keeping accomplishments with their employers. Your latest general PDF is the fallback. Check **Applications** to see which résumé went out.

For an optional copy, open the job in **Applications → Résumé copy → Save tailored copy**. Saving a copy has no effect on automatic applications. **Application worksheet** is a separate review copy with job notes and answers.

Open [@EasyJobAppsBot](https://t.me/EasyJobAppsBot) in Telegram and tap **Open app**. Approved applicants create their own account once. Returning users sign in automatically.

- **Update your profile.** Send `/profile` for help changing your bio, saving a job board or adding a résumé PDF. Telegram sees what you send. [See the confirmation steps](docs/workspace.md#update-your-profile-in-telegram).
- **Find jobs.** Send a public posting link to the bot. Name the applicant or choose a profile in chat. A matching Recruitee link can trigger an immediate application on a 12-hour search. Include **Draft** to save it instead. Check `/drafts` for progress.
- **Schedule searches.** In **Job boards**, add keywords and choose a daily schedule for Ashby, Greenhouse or Workday. Recruitee supports daily scans or checks every 12 hours. New schedules start with two daily scans. Eligible matches can go out after each scan or at a time you choose. [Read the job board guide](docs/workspace.md#job-boards-in-telegram).
- **Company holds and limits.** Open **Applications → Jobs → Company holds & limits** to skip an employer or set a rolling application limit per company. Searches continue during a hold.
- **Control Auto-apply.** Check each board’s status in **Job boards** or send `/autoapply`. Choose **Pause Auto-apply** on one board to keep searching without sending. Skip a job in **Applications → Update team**. Choose **Save drafts only** or send `/auto_off` to stop automatic submissions for the profile.
- **Workday Auto-apply is an early preview.** Save the private login for the employer’s Workday site under **Manage**. Reply to supported questions to resume without a new review. Workday may save fields before submission. Verification and unsupported forms need your help. [Check requirements](docs/workspace.md#workday-auto-apply-in-telegram).
- **Find an employer’s board for free.** Use **Find employer board** for a supported public job link. The [public rules](https://app.easyjobapps.com/workspace/board-handlers.json) contain only site names and path patterns. The extension uses a packaged copy. You can also [download the public Python readers and offline tests](https://app.easyjobapps.com/workspace/board-readers.zip) without an account.
- **Get alerts.** Each person controls their own alerts in **Sharing**. Send `/questions` or open **Applications → Questions** for missing details, even with alerts muted. Auto-apply can resume eligible jobs after the final answer. [See alert and chat commands](docs/workspace.md#telegram-alerts-and-ai-chat).
- **Chat with your own AI provider.** Under **Sharing → Telegram AI**, enter your provider’s HTTPS base URL ending in `/v1`, model ID and personal key. The host encrypts the key. Your provider receives ordinary chat messages and up to three recent exchanges. Temporary context expires after 30 minutes of inactivity. Replies to question alerts stay out of AI chat. Ask “What’s good?” for a progress report or “What do you know about me?” for a private profile summary. Use `/personalize` to review and optionally include a career summary in AI requests.
- **Invite a manager.** Choose **Sharing → Invite a manager**. Send the link or show the QR code privately. The first person to accept within ten minutes can edit that profile, see its history, download documents and prepare drafts. You retain ownership and can revoke access.

This hosted workspace is separate from local browser profiles, the offline demo and the extension’s optional personal bot. [Read the sharing guide](docs/workspace.md) before you accept or send an invitation.

## Workspace

Choose **Workspace** beside the extension's profile picker. Create local profiles, invite a manager or viewer on your own host, or pair devices directly. An optional encrypted mailbox lets two people exchange edits at different times. [Read the setup, privacy and offline guide](docs/workspace.md) before sharing a real profile.

Workspace sync is opt-in. The existing side panel uses independent copies. Its profile data and API keys are never uploaded by opening Workspace.

## Install the preview

1. Download the extension ZIP from the preview on the [`easyjobapps` releases page](https://github.com/karpatic/easyjobapps/releases). The automatic source downloads require a build.
2. Extract the whole ZIP to a permanent folder. Consider using a separate Chrome profile because the extension requests access to all sites.
3. Go to `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**.
4. Choose the extracted folder containing `manifest.json` and `dist/`. Pin Free Job Apps and click its icon to open the side panel.
5. Add your own résumé and bio. Under **Settings → AI provider**, choose **OpenAI** and select **Set/Edit** for your key, or use a custom server as described below. [API usage is billed separately from ChatGPT](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform).

No application server, Telegram setup or GitHub account is required to use the extension. Distribution is by ZIP. There is no planned app store release.

## Getting updates

- **Telegram** opens the current version each time. If an update notice appears, keep a copy of anything unsaved, close the Mini App and tap **Open app** again. You can keep your existing account.
- **Website** users can save their work and refresh. The offline editor fetches current files on its next online launch.
- **Chrome extension** users can check for releases in the side panel. Chrome needs the file replacement and reload steps below.

## Update an unpacked extension

Open **Updates** in the Chrome side panel and select **Check now**. Automatic checks are off by default. Turn on **Check when I open Free Job Apps** to check at most once every 24 hours across all profiles. **Check now** always retries, including after an offline check.

**Update available** means GitHub has a newer release with an installable ZIP. Choose **View release** and download the extension ZIP under Assets. If your copy predates the Updates button, start at the [releases page](https://github.com/karpatic/easyjobapps/releases).

1. Save your work and close the panel. Extract the new ZIP in a separate folder.
2. Replace the old extension files in the original folder. Keep the path to `manifest.json` exactly the same.
3. In the same Chrome profile, open `chrome://extensions`, make sure **Developer mode** is on and click **Reload** on Free Job Apps. **Remove** can erase extension data. Refresh any job tabs you already had open after saving your work.

## Privacy

- Profiles, templates, applications and generated documents are stored in Chrome storage and IndexedDB. The API key is also stored locally. Keep the browser profile private.
- AI operations send relevant résumé, profile, job or form content to your selected AI provider. Loading jobs and processing forms can update the active profile’s AI notes. Use sample data for testing.
- PDF conversion runs locally with the bundled Pandoc and SwiftLaTeX WebAssembly runtimes.
- Optional update checks read the public GitHub releases list. GitHub sees ordinary connection details such as your IP address. The request omits cookies, referrer, API keys, installed version and application data. Chrome saves the preference, check time and latest available version. There is no automatic download or installation.
- Optional Telegram chat connects directly to the Telegram Bot API. Telegram receives your messages and replies, which may contain profile information. Chrome keeps the bot token and local Telegram history separately from folder exports. Keep pairing links private.
- Optional folder sync excludes custom server settings and keys. It writes the hosted OpenAI key in plain text in `free-job-apps-profile.json`. Keep that folder outside the repository and any shared location.

## Applications and model choices

For a public Greenhouse posting, choose **Manually Load**, paste a link like `https://job-boards.greenhouse.io/example/jobs/1234` and choose **Preview job**. If a company embeds a supported Greenhouse form, choose **Apply** on that page to see **Preview job** beside **Open Greenhouse form**. Preview sends the board and job number to [Greenhouse's public Job Board API](https://docs.greenhouse.io/job-board.html#retrieve-a-job) without the original tracking parameters, cookies, profile or AI key. Check the listing and choose **Use job** to save it, or **Cancel** to leave the current job alone. Keep the original employer link for referrals.

A direct Storyblok posting link such as `https://www.storyblok.com/job?gh_jid=1234` also works. Expand **Application questions** to see the public questions, including which ones the employer marked required. Hidden inputs are excluded. The actual form may include additional questions. This preview stays out of your saved job and AI requests. No answers are filled or submitted during preview.

If you have a Free Job Apps job file, choose **Manually Load → Job file (.json)**. Check the employer, title, link and description. **Cancel** leaves the current job in place. **Use job** saves a new record for the active profile and replaces the current posting shared across profiles. Save any drafts you need first. Importing a job does not send it to a model or apply for you.

Job files are UTF-8 JSON up to 256 KiB. Use exactly these fields. The link must use HTTPS, with no credentials, fragment or tracking parameters. A numeric `gh_jid` is allowed.

```json
{
  "format": "free-job-apps-job",
  "version": 1,
  "job": {
    "companyName": "Example",
    "jobTitle": "Designer",
    "text": "Design and test new products.",
    "link": "https://example.org/jobs/123"
  }
}
```

Open the job description and choose **Load Job**. On a separate application page, choose **Apply**. The extension looks for the site's application first, then checks ordinary form controls. It leaves existing answers in place. Verify every field and attachment. LinkedIn Easy Apply can still submit after the delay described above. If **Message Recruiter** is enabled, it can send a message after confirmation.

If the employer embeds a Greenhouse application, **Apply** skips the surrounding page. Check the board and job number before choosing **Open Greenhouse form**. That opens a separate tab without forwarding referral parameters. If you need a referral credited, stay on the original form. Check the employer and title before choosing **Apply** in the new tab.

To create a PDF, choose a saved résumé or cover letter with your own text. Choose **Create PDF** to ask the selected model for a draft. The PDF builds on your computer. Check the PDF, especially names, dates, and qualifications. Changing the job, profile or source document during generation discards the pending result.

**Edit Resume** and **Edit Cover Letter** open the generated draft. You can correct the text directly, keeping the YAML field names and indentation. **Save Changes** builds the new PDF locally and replaces the old draft and PDF together after a successful build. For an AI edit, choose text or layout, enter instructions and choose **Suggest changes**. The extension sends that draft or layout and your instructions to your selected provider. Review the suggestion, choose **Use suggestion** or **Discard**, and save when ready.

For unresolved questions, use **Show on page** or type an answer and choose **Fill**. **Ask assistant** optionally drafts answers and next steps using your profile's AI provider. Review and edit each draft before choosing **Fill**. Complete sensitive questions and custom controls on the site. The assistant cannot submit or message anyone.

For an OpenAI-compatible server, choose **Settings → AI provider → Custom server (local or HTTPS)**. Enter a trusted HTTPS base URL or a loopback address such as `http://127.0.0.1:8081/v1`. Plain HTTP works only with localhost or 127.0.0.1. Enter a dedicated server key if required. Editing the URL clears that key. Switching to a different endpoint also clears the previous server’s models and task priorities. Changing just the key keeps your model choices.

Choose **List models** or type an ID under **Server models**. Listing models runs no inference. Check the host when Chrome asks for access.

**Test first model** sends the first model in the list a short math question and checks for the correct JSON answer. The optional test uses your current URL and key, even before you save. It makes one Chat Completions request, which may cost money. It sends no application or profile data and never tries a backup model. You can run this test even if the server has no model list. Click **Save** to keep the settings.

Under **OpenAI models** or **Server models**, enter up to five Chat Completions model IDs in priority order. Choose a first model per task and save. On a timeout, rate limit, unavailable model or server failure, the remaining models are tried in order on the same provider. A custom server failure never switches to OpenAI. Retries can incur charges. Authentication failures, refusals and cancellation stop the request.

With a custom server, **AI Internal Notes** stays editable. **Update AI notes automatically** starts off. Turning it on adds background requests with your bio, selected résumé and job or unanswered field details. Changing the server URL or key turns it off again. For a server with a tight request limit, leave it off. Job and company details are extracted together, one section at a time.

## Optional Telegram chat

1. In Chrome 120 or newer, select the Free Job Apps profile you want to use. Configure its AI provider in **Settings**. If Chrome is still using older permissions, choose **Reload extension** and reopen the panel.
2. Send `/newbot` to [@BotFather](https://t.me/BotFather) in Telegram. Create a dedicated bot for this profile. Sharing a bot with another device or service can interrupt delivery. Existing webhooks block setup.
3. In **Chat → Telegram**, paste the bot token and click **Connect**. Use **Open Telegram** or **Copy link** to open the private link in your own account. Tap **Start** within 10 minutes. The first account to use the link is paired.
4. Send a private text message to your bot. You can close the side panel. Keep the computer awake, Chrome running and the extension enabled. There is no helper to install. The extension sends recent conversation and relevant job and applicant context to this profile's AI provider. Review proposed edits in **Chat → Telegram**. Chat cannot submit applications.

**Pause** stops polling until you resume. Telegram keeps undelivered updates for up to 24 hours. If a reply fails, check the status in **Chat → Telegram**. **Retry** resumes queued work or renews an expired pairing link. An interruption after Telegram accepts a message but before Chrome records delivery can cause a duplicate reply.

**Reset** clears this profile's local Telegram conversation, suggestions and queued replies. **Disconnect** also removes the saved token and pairing. Neither deletes messages from Telegram or the former relay. Use BotFather to revoke a leaked token.

## Telegram Mini App preview

Run `npm run build:miniapp` after installing dependencies. Open `packages/miniapp/offline.html` to try the sample profile, job tracker and editable documents. The pay-per-use examples run locally and cannot charge you. The separate `index.html` build supports Telegram’s Mini App interface.

To transfer data, choose **Settings → Local Folder → Download profile for Telegram Mini App** in the matching extension build. This file excludes saved credentials and contains personal information in plain text. In the Mini App choose **Transfer**. See the [Mini App guide](miniapp/README.md) for export limits and how to import back into a fresh Chrome profile.

## Report a bug or request a feature

In the extension, select **Submit Request**. Choose the affected area and describe the steps, what happened and what you expected. Use sample data. Keep names, resumes, keys and private links out of the report.

**Draft with AI** uses the selected profile’s AI provider. Hosted API charges may apply. The provider receives the report fields, extension version, Chrome major version and operating system. A proposed cause is a hypothesis for the maintainer to check. **Review without AI** works without a key.

Edit the title and description before choosing **Review on GitHub**. That link includes the text in the URL, which can stay in browser history. Sign in to GitHub to submit the public issue. Closing the request dialog discards the local draft. No code changes are made on the reporting device.

## Build from source

Use Node.js 22 and npm. From the repository root, run

```sh
npm ci
npm run package
```

The installable folder is `output/` and the extension ZIP is under `packages/`. To build without making a ZIP, use `npm run build`. The ZIP includes the license and corresponding source under `SOURCE/`. See [SOURCE.md](SOURCE.md) for rebuild instructions and third-party notices.

## Develop and contribute

For live development, build once and load the repository root as the unpacked extension. Run `npm run start` for Webpack Dev Server on port `3011`. It writes to `dist/` and can reload the extension and the active tab. Avoid testing against live applications.

Run `npm test` after building. For targeted checks, run

```sh
npm run test:package
npm run test:static-resources
npm run test:folder-sync
npm run test:model
npm run test:yaml
```

Commit source and tests. Keep generated builds, personal data and credentials out of commits. Build releases from a clean checkout. If you have a clone from before the history cleanup, clone again and reapply only reviewed changes. Merging the old history would restore files that were removed for privacy.

Keep source on `main`. Build releases locally on the project’s build machine with `npm ci` and `npm run package`. For an authorized website release, push the reviewed contents of `dist/`, including `CNAME` and `.nojekyll`, to the root of `gh-pages`. GitHub Pages publishes that branch automatically at [easyjobapps.com](https://easyjobapps.com/). The hosted workspace deploys separately.

For a new preview, increment the numeric Chrome manifest version, set `version_name` to `X.Y.Z-preview.YYYYMMDD` and use that name in the download page's ZIP query string. Use one preview per package version per day. Tag the release with `v` followed by that name and attach `freejobapps-chrome-extension-X.Y.Z.zip`. A stable `vX.Y.Z` follows its previews. The checker considers the first 30 releases and skips drafts and releases without a matching ZIP.

## License

[GPL-3.0-or-later](LICENSE). See [third-party notices](client/pdf/vendor/THIRD_PARTY_NOTICES.md) for the PDF runtime.
