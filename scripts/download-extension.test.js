import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')
const packageJson = JSON.parse(read('package.json'))
const packageLock = JSON.parse(read('package-lock.json'))
const zipName = `${packageJson.name}-${packageJson.version}.zip`
const websiteName = ['Easy', 'Job', 'Apps'].join(' ')
const websiteTitle = `${websiteName} | Free Online Job Application Helper`
const appSource = read('client/components/App_Index.js')
const coverSource = read('static/index.html')
const manifest = JSON.parse(read('manifest.json'))
const webpackSource = read('webpack.config.js')
const outputSource = read('output.js')
const packageSource = read('scripts/package-extension.js')

const policyLinks = [
  'https://arstechnica.com/gadgets/2026/03/with-developer-verification-googles-apple-envy-threatens-to-dismantle-androids-open-legacy/',
  'https://www.eff.org/deeplinks/2021/12/chrome-users-beware-manifest-v3-deceitful-and-threatening',
]

const removedPolicyLinks = [
  'https://developer.android.com/developer-verification',
  'https://developer.chrome.com/docs/extensions/develop/migrate/mv2-deprecation-timeline',
  'https://developer.chrome.com/docs/webstore/program-policies/policies',
]

test('dedicated cover page links to the separate offline editor and extension download dialog', () => {
  assert.equal(packageJson.version, packageLock.version)
  assert.equal(packageJson.version, packageLock.packages[''].version)
  assert.match(coverSource, new RegExp(`<title>${websiteTitle}</title>`))
  assert.match(coverSource, /href="\/popup\.html">Open offline editor/)
  assert.match(coverSource, /data-download-open>Download Extension/)
  assert.match(coverSource, /<dialog class="downloadDialog" id="download-extension"/)
  assert.match(coverSource, new RegExp(`href="/${zipName.replaceAll('.', '\\.')}`))
  assert.ok(coverSource.includes(`href="/${zipName}?v=${manifest.version_name}"`))
  assert.doesNotMatch(appSource, /downloadExtension|Download Extension/)
  assert.equal(manifest.side_panel.default_path, 'dist/popup.html')
  assert.match(webpackSource, /filename: 'index\.html',[\s\S]*template: '\.\/static\/index\.html'/)
  assert.match(webpackSource, /filename: 'popup\.html'/)
})

test('download modal is accessible and gives complete install instructions', () => {
  assert.match(coverSource, /<dialog class="downloadDialog" id="download-extension" aria-labelledby="download-title">/)
  assert.match(coverSource, /aria-label="Close download instructions"/)
  assert.match(coverSource, /downloadDialog\.showModal\(\)/)
  assert.match(coverSource, /downloadDialog\.close\(\)/)

  for (const requiredCopy of [
    'extract it to a folder',
    'chrome://extensions',
    'Chrome blocks that link',
    'Developer mode',
    'Load unpacked',
    "Chrome's puzzle-piece toolbar menu",
  ]) {
    assert.match(coverSource, new RegExp(requiredCopy.replaceAll('/', '\\/')))
  }
})

test('download modal and package metadata declare GPL-3.0-or-later terms', () => {
  assert.equal(packageJson.license, 'GPL-3.0-or-later')
  assert.equal(packageLock.packages[''].license, 'GPL-3.0-or-later')
  assert.equal(existsSync('LICENSE'), true)
  assert.match(read('LICENSE'), /GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/)

  for (const requiredCopy of [
    'GPL-3.0-or-later',
    'use, study,',
    'modify it privately',
    'If you redistribute it',
    'attribution and copyright notices',
    'provide corresponding source',
    'same license',
    'no warranty to the extent permitted by law',
  ]) {
    assert.match(coverSource, new RegExp(requiredCopy))
  }
})

test('download modal frames Web Store absence as opinion and links safe references', () => {
  assert.match(coverSource, /No app-store release is planned\./)
  assert.match(coverSource, /Plans for Chrome Web Store, Apple App Store, and\s+other app-store listings or submissions are officially retired\./)
  assert.match(coverSource, /Direct ZIP distribution is the\s+supported path\./)
  assert.match(coverSource, /We do not support Google's direction for browser extensions or the Android ecosystem\.\s+That is a project position/)
  assert.match(coverSource, /<details>\s*<summary>License and distribution<\/summary>/)

  for (const url of policyLinks) {
    assert.ok(coverSource.includes(`href="${url}" target="_blank" rel="noopener noreferrer"`), url)
  }

  for (const url of removedPolicyLinks) {
    assert.doesNotMatch(coverSource, new RegExp(url.replaceAll('/', '\\/').replaceAll('.', '\\.')))
  }
})

test('packaging copies LICENSE and publishes the generated ZIP without recursive packaging', () => {
  assert.match(outputSource, /copyFileWithStructure\('\.\/LICENSE', path\.join\(outputDir, 'LICENSE'\)\)/)
  assert.match(outputSource, /!entry\.name\.endsWith\('\.zip'\)/)
  assert.match(packageSource, /const staticZipPath = join\(rootDir, 'dist', zipName\)/)
  assert.match(packageSource, /copyFileSync\(zipPath, staticZipPath\)/)
  assert.match(packageSource, /entryName\.endsWith\('\.zip'\)/)
  assert.match(outputSource, /function copyCorrespondingSource\(\)/)
  assert.match(outputSource, /\['client', 'shared', 'rsc', 'static'\]/)
  assert.match(outputSource, /'\.babelrc'.*'webpack\.config\.js'.*'SOURCE\.md'/)
  assert.match(outputSource, /path\.join\(sourceOutputDir, 'README\.md'\)/)
})
