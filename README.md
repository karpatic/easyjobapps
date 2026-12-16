# Free Job Apps

A Chrome side panel for loading job descriptions, drafting résumés and cover letters, generating PDFs locally, and filling supported forms. This is a preview. Job boards change often, and form filling can miss answers or file uploads.

**On LinkedIn, Apply can submit a real application after a 20-second delay, even when Continuous Mode is off.** Try Manually Load with a sample job first. Review everything the AI writes and verify attachments yourself.

## Install the preview

1. Download the extension ZIP from the preview on the [`easyjobapps` releases page](https://github.com/karpatic/easyjobapps/releases). The automatic source downloads require a build.
2. Extract the whole ZIP to a permanent folder. Consider using a separate Chrome profile because the extension requests access to all sites.
3. Go to `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**.
4. Choose the extracted folder containing `manifest.json` and `dist/`. Pin Free Job Apps and click its icon to open the side panel.
5. Add your own résumé and bio. In **Settings** under **OpenAI API Key**, select **Set/Edit** to enter your own key for AI features. [API usage is billed separately from ChatGPT](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform).

No application server, Telegram setup or GitHub account is required to use the extension. Distribution is by ZIP. There is no planned app store release.

## Privacy

- Profiles, templates, applications and generated documents are stored in Chrome storage and IndexedDB. The API key is also stored locally. Keep the browser profile private.
- AI operations send relevant résumé, profile, job or form content directly to OpenAI. Loading jobs and processing forms can update the active profile’s AI notes. Use sample data for testing.
- PDF conversion runs locally with the bundled Pandoc and SwiftLaTeX WebAssembly runtimes.
- Optional Telegram chat stores messages on a separate relay. Leave it off for browser-only chat.
- Optional folder sync writes the API key in plain text in `free-job-apps-profile.json`. Keep that folder outside the repository and any shared location.

## Build from source

Use Node.js 22 and npm. From the repository root, run

```sh
npm ci
npm run package
```

The installable folder is `output/` and the extension ZIP is under `packages/`. To build without making a ZIP, use `npm run build`. The ZIP includes the license and corresponding source under `SOURCE/`. See [SOURCE.md](SOURCE.md) for rebuild instructions and third-party notices.

## Develop and contribute

For live development, build once and load the repository root as the unpacked extension. Run `npm run start` for Webpack Dev Server on port `3011`. It writes to `dist/` and can reload the extension and the active tab. Avoid testing against live applications.

Run `npm test` after building. Some older form, document-state and chat tests still refer to removed modules or previous behavior. For targeted checks, run

```sh
npm run test:package
npm run test:static-resources
npm run test:folder-sync
npm run test:model
npm run test:yaml
```

Commit source and tests. Keep generated builds, personal data and credentials out of commits. Build releases from a clean checkout. If you have a clone from before the history cleanup, clone again and reapply only reviewed changes. Merging the old history would restore files that were removed for privacy.

Pushing to `main` updates the code on GitHub. Publishing the static site is a separate manual action in the Deploy GitHub Pages workflow.

## License

[GPL-3.0-or-later](LICENSE). See [third-party notices](client/pdf/vendor/THIRD_PARTY_NOTICES.md) for the PDF runtime.
