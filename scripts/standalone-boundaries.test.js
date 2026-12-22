import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')
const packageJson = JSON.parse(read('package.json'))
const manifest = JSON.parse(read('manifest.json'))

test('manifest network permissions are standalone and narrowly scoped', () => {
  const legacyApiHostPattern = new RegExp(['easy', 'job', 'apps'].join(''), 'i')
  assert.deepEqual(manifest.host_permissions.toSorted(), [
    'https://api.openai.com/v1/chat/completions',
    'https://api.openai.com/v1/models',
    'http://localhost/*',
    'http://127.0.0.1/*',
    'https://localhost/*',
    'https://127.0.0.1/*',
    'https://api.telegram.org/*',
  ].toSorted())
  assert.deepEqual(manifest.optional_host_permissions, ['https://*/*'])
  assert.equal(
    manifest.host_permissions
      .some((host) => legacyApiHostPattern.test(host) || /localhost:3002|staging|trogdor/i.test(host)),
    false,
  )
  assert.equal(manifest.minimum_chrome_version, '120')
  assert.ok(manifest.permissions.includes('alarms'))
  assert.doesNotMatch(read('client/components/service-worker.js'), /api\.telegram\.org/)
})

test('extension policy allows packaged WebAssembly and only local PDF workers', () => {
  const policy = manifest.content_security_policy.extension_pages
  assert.match(policy, /script-src 'self' 'wasm-unsafe-eval';/)
  assert.match(policy, /worker-src 'self'(?:;|$)/)
  assert.doesNotMatch(read('client/components/service-worker.js'), /getfrom\.net|127\.0\.0\.1:4422/)
})

test('package scripts do not expose server, auth, payment, or deployment flows', () => {
  const scripts = packageJson.scripts
  for (const forbidden of ['dev', 'prod', 'servers', 'staging', 'stripe', 'watchbuild', 'watchserver', 'latex', 'loadlatex', 'test:deploy']) {
    assert.equal(Object.hasOwn(scripts, forbidden), false, forbidden)
  }
  assert.equal(typeof scripts.start, 'string')
  assert.equal(typeof scripts.build, 'string')
  assert.equal(typeof scripts.package, 'string')
})

test('server-only and auth/payment dependencies are absent', () => {
  const allDeps = { ...packageJson.dependencies, ...packageJson.devDependencies }
  for (const forbidden of [
    '@metamask/detect-provider',
    '@webauthn/server',
    'bcrypt',
    'body-parser',
    'cors',
    'express',
    'express-session',
    'google-auth-library',
    'jsonwebtoken',
    'jwt-decode',
    'passport',
    'passport-google-oauth20',
    'passport-jwt',
    'passport-local',
    'sqlite3',
  ]) {
    assert.equal(Object.hasOwn(allDeps, forbidden), false, forbidden)
  }
})

test('development server has no backend proxy and SFTP config is removed', () => {
  assert.equal(existsSync('.vscode/sftp.json'), false)
  assert.doesNotMatch(read('webpack.config.js'), /\bproxy\s*:/)
})

test('packager rejects maps, server code, secrets, and package recursion', () => {
  const source = read('scripts/package-extension.js')
  assert.match(source, /entryName\.endsWith\('\.map'\)/)
  assert.match(source, /'node_modules'/)
  assert.match(source, /'server'/)
  assert.match(source, /'sftp\.json'/)
  assert.match(source, /entryName\.endsWith\('\.zip'\)/)
})
