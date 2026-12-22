import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

// Exercise the actual packager without reading user files or touching the real build.
function packageFixture(t, entry) {
  const dir = mkdtempSync(join(tmpdir(), 'freejobapps-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'package.json'), '{"name":"fixture","version":"1.0.0"}')
  const path = join(dir, 'output', entry)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(join(dir, 'output/manifest.json'), '{}')
  writeFileSync(path, 'synthetic data')
  const result = spawnSync(process.execPath, [resolve('scripts/package-extension.js')], {
    cwd: dir, encoding: 'utf8',
  })
  return { ...result, published: existsSync(join(dir, 'dist/fixture-1.0.0.zip')) }
}

test('private data and development artifacts block ZIP publication', t => {
  for (const name of [
    'SOURCE/rsc/mine/example.txt', 'SOURCE/client/free-job-apps-profile.json',
    'SOURCE/client/.env.local', 'SOURCE/shared/.vscode/sftp.json',
    'SOURCE/client/shared.7z', 'dist/export.7Z.001', 'SOURCE/shared/examplepass.txt',
    'SOURCE/rsc/Applicant.PDF', 'SOURCE/client/users.json', 'SOURCE/client/local.db',
    'SOURCE/client/stripe_events.txt', 'SOURCE/shared/.git/config', 'dist/popup.js.map',
  ]) {
    const result = packageFixture(t, name)
    assert.equal(result.status, 1, name)
    assert.match(result.stderr, /Refusing/, name)
    assert.equal(result.published, false, name)
  }
})

test('the corresponding source includes TeX font maps', t => {
  const result = packageFixture(t, 'SOURCE/client/pdf/vendor/texlive/pdftex.map')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.published, true)
})
