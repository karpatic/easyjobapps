import { copyFileSync, cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { deflateRawSync } from 'node:zlib'

const rootDir = process.cwd()
const outputDir = join(rootDir, 'output')
const packageDir = join(rootDir, 'packages')
const packageJson = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
const zipName = `${packageJson.name}-${packageJson.version}.zip`
const zipPath = join(packageDir, zipName)
const staticZipPath = join(rootDir, 'dist', zipName)

const FIXED_DOS_TIME = 0
const FIXED_DOS_DATE = 33 // 1980-01-01
const FORBIDDEN_PARTS = new Set([
  '.git',
  '.hermes',
  '.codex',
  '.agents',
  '.env',
  '.vscode',
  'mine',
  'users.json',
  'user_payments.json',
  'stripe_events.txt',
  'node_modules',
  'packages',
  'scripts',
  'server',
  'sftp.json',
])

function makeCrcTable() {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  return table
}

const crcTable = makeCrcTable()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function listFiles(directory) {
  const entries = readdirSync(directory, { withFileTypes: true })
  return entries.flatMap((entry) => {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) return listFiles(fullPath)
    if (!entry.isFile()) return []
    return [fullPath]
  })
}

function validateEntry(entryName) {
  const parts = entryName.toLowerCase().split('/')
  const file = parts.at(-1)
  const fontMap = /^SOURCE\/client\/pdf\/vendor\/texlive\/[^/]+\.map$/.test(entryName)
  if (entryName.endsWith('.map') && !fontMap) throw new Error(`Refusing to package source map: ${entryName}`)
  if (parts.some((part) => FORBIDDEN_PARTS.has(part))) throw new Error(`Refusing forbidden package entry: ${entryName}`)
  if (parts.some(part => part.startsWith('.env') || part.startsWith('.dev.vars')) ||
      file.endsWith('pass.txt') || /\.7z(?:\.|$)/.test(file) ||
      file.startsWith('free-job-apps-profile') || /\.(?:db(?:-.*)?|sqlite.*|pdf|docx?|pem|key|p12|pfx|log)$/.test(file)) {
    throw new Error(`Refusing private data in extension: ${entryName}`)
  }
  if (entryName.endsWith('.zip')) throw new Error(`Refusing recursive package entry: ${entryName}`)
}

function u16(value) {
  const buffer = Buffer.alloc(2)
  buffer.writeUInt16LE(value)
  return buffer
}

function u32(value) {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32LE(value >>> 0)
  return buffer
}

function createZip(files) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const file of files) {
    const entryName = relative(outputDir, file).split(sep).join('/')
    validateEntry(entryName)

    const source = readFileSync(file)
    const compressed = deflateRawSync(source, { level: 9 })
    const name = Buffer.from(entryName)
    const crc = crc32(source)

    const localHeader = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(8),
      u16(FIXED_DOS_TIME),
      u16(FIXED_DOS_DATE),
      u32(crc),
      u32(compressed.length),
      u32(source.length),
      u16(name.length),
      u16(0),
      name,
    ])

    localParts.push(localHeader, compressed)

    centralParts.push(Buffer.concat([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0),
      u16(8),
      u16(FIXED_DOS_TIME),
      u16(FIXED_DOS_DATE),
      u32(crc),
      u32(compressed.length),
      u32(source.length),
      u16(name.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      name,
    ]))

    offset += localHeader.length + compressed.length
  }

  const centralDirectory = Buffer.concat(centralParts)
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralDirectory.length),
    u32(offset),
    u16(0),
  ])

  return Buffer.concat([...localParts, centralDirectory, end])
}

if (!statSync(outputDir, { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error('Run npm run build before packaging.')
}

mkdirSync(packageDir, { recursive: true })
rmSync(zipPath, { force: true })

const files = listFiles(outputDir).sort((a, b) => a.localeCompare(b))
if (!files.some((file) => relative(outputDir, file) === 'manifest.json')) {
  throw new Error('output/manifest.json is required.')
}

writeFileSync(zipPath, createZip(files))
mkdirSync(dirname(staticZipPath), { recursive: true })
copyFileSync(zipPath, staticZipPath)
// The Pages branch serves this directory as-is, including the selected runtime assets.
const siteDir = dirname(staticZipPath)
cpSync(join(outputDir, 'rsc'), join(siteDir, 'rsc'), { recursive: true })
writeFileSync(join(siteDir, '.nojekyll'), '')
writeFileSync(join(siteDir, 'CNAME'), 'easyjobapps.com\n')

console.log(`Packaged ${files.length} files into ${zipPath}`)
console.log(`Copied package to ${staticZipPath}`)
