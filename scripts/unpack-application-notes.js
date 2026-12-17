// Standalone, user-invoked only. No network, app startup hooks or browser writes.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { profileFilename, validatePortableProfile } from '../client/components/app/local-folder-sync.js'

const archive = fileURLToPath(new URL('../docs/application-notes.7z', import.meta.url))
const home = homedir()
const windows = process.platform === 'win32'
const local = windows ? process.env.LOCALAPPDATA || join(home, 'AppData', 'Local')
  : process.platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : join(home, '.local', 'share')
const base = join(local, 'free-job-apps', 'application-notes')

function sevenZip() {
  const dirs = (process.env.PATH || '').split(delimiter).filter(isAbsolute)
  if (windows && process.env.ProgramFiles) dirs.unshift(join(process.env.ProgramFiles, '7-Zip'))
  dirs.push(join(home, 'Applications', '7zip'))
  for (const dir of dirs) {
    for (const name of windows ? ['7z.exe', '7zz.exe'] : ['7zz', '7z']) {
      const file = join(dir, name)
      try {
        accessSync(file, constants.X_OK)
        if (lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()) return file
      } catch {}
    }
  }
  throw new Error('Install 7-Zip (7zz or 7z) and retry.')
}

function checkProfiles(dir, fresh) {
  const root = join(dir, 'Application-notes')
  if (!lstatSync(root).isDirectory() || !lstatSync(join(root, 'START-HERE.txt')).isFile()) throw Error()
  const people = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
  if (people.length !== 2) throw Error()
  for (const { name } of people) {
    const folder = join(root, name, 'Import')
    const path = join(folder, profileFilename())
    if (!lstatSync(folder).isDirectory() || !lstatSync(path).isFile()) throw Error()
    const { profile } = validatePortableProfile(JSON.parse(readFileSync(path, 'utf8')))
    if (fresh && (profile.username !== name || Object.hasOwn(profile, 'openaikey') ||
        !profile.bio || !profile.resumes.length || !profile.coverletters.length)) throw Error()
  }
}

function unpack() {
  process.umask(0o077)
  const version = createHash('sha256').update(readFileSync(archive)).digest('hex').slice(0, 16)
  const dest = join(base, version)
  if (existsSync(dest)) {
    try { checkProfiles(dest, false) } catch {
      throw new Error('Existing extraction needs review. Preserve your files before moving this folder and retrying: ' + dest)
    }
    return dest
  }

  const exe = sevenZip()
  const project = basename(fileURLToPath(new URL('../', import.meta.url))).toLowerCase()
  const file = join(home, 'Desktop', project + 'pass.txt')
  let input
  if (existsSync(file)) {
    if (!lstatSync(file).isFile()) throw Error()
    const line = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n$/, '')
    if (!line || /[\r\n\0]/.test(line)) throw new Error('The Desktop password file must contain one line.')
    input = Buffer.from(line + '\n')
  } else if (!process.stdin.isTTY) {
    throw new Error('No Desktop password file. Run from a terminal to enter the password privately.')
  }

  mkdirSync(base, { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(base, '.extract-'))
  try {
    if (!input) console.error('Enter the shared 7-Zip password (hidden), then press Enter.')
    const result = spawnSync(exe, ['x', '-sccUTF-8', '-y', '-o' + temp, archive], {
      cwd: temp, input, stdio: [input ? 'pipe' : 'inherit', 'ignore', 'ignore'], windowsHide: true,
    })
    if (result.status !== 0) throw new Error('Extraction failed. Check the password and archive.')
    try { checkProfiles(temp, true) } catch { throw new Error('Extracted profile validation failed.') }
    renameSync(temp, dest)
    return dest
  } finally {
    input?.fill(0)
    if (existsSync(temp)) rmSync(temp, { recursive: true, force: true })
  }
}

try {
  console.log('Profiles ready. Open', join(unpack(), 'Application-notes', 'START-HERE.txt'))
} catch (error) {
  console.error(error.message || 'Could not read the local archive or password file.')
  process.exitCode = 1
}
