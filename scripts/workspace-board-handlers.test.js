import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { employerBoard, findEmployerBoard } from '../workspace/boards.js'

const registry = JSON.parse(readFileSync('workspace/board-handlers.json', 'utf8'))
const uuid = 'deadbeef-0000-0042-1234-000000000001'
const workday = 'https://example.wd12.myworkdayjobs.com'
const cases = [
  ['greenhouse', 'https://job-boards.eu.greenhouse.io/Example/jobs/123?gh_src=source', 'https://job-boards.eu.greenhouse.io/Example'],
  ['greenhouse', 'https://boards.greenhouse.io/example/jobs/42/', 'https://boards.greenhouse.io/example'],
  ['lever', 'https://jobs.eu.lever.co/test/' + uuid + '/apply', 'https://jobs.eu.lever.co/test'],
  ['ashby', 'https://jobs.ashbyhq.com/test/' + uuid + '/application', 'https://jobs.ashbyhq.com/test'],
  ['recruitee', 'https://example.recruitee.com/o/test-role?ref=example', 'https://example.recruitee.com/'],
  ['workday', workday + '/en-US/Careers/job/New%20York/Editor_J1/apply#step', workday + '/Careers'],
  ['workday', workday + '/Jobs/job/Editor_R123', workday + '/Jobs'],
]

test('public handlers derive same-origin boards and preserve regional sites without carrying posting data', () => {
  for (const [provider, input, url] of cases) {
    assert.deepEqual(employerBoard(input, registry), { provider, url })
    assert.deepEqual(employerBoard(url, registry), { provider, url })
  }
  const restricted = structuredClone(registry)
  restricted.handlers.find((rule) => rule.provider === 'workday').paths = ['/:board']
  assert.equal(employerBoard(cases.at(-1)[1], restricted), undefined)
})

test('unsupported, private and malformed links never produce a board suggestion', () => {
  for (const input of [
    'https://jobs.ashbyhq.com/wrong/123', 'https://jobs.lever.co/abc/123',
    'https://jobs.lever.co/abc?token=private', 'https://example.recruitee.com@bad.example/o/example',
    'https://api.recruitee.com/o/example', 'https://example.recruitee.com.example.org/o/test',
    'http://example.recruitee.com/o/example', 'https://example.recruitee.com/login',
    'https://boards.greenhouse.io/example/jobs/0', workday + '.example.org/Jobs',
    workday + '/Jobs/job/a%2fb/foo_123', workday + '/Jobs/job/Remote/%ff_123',
    'javascript:alert(1)', null,
  ]) assert.equal(employerBoard(input, registry), undefined)
})

test('unknown versions, domains, scripts and extra fields invalidate the registry', () => {
  const base = registry.handlers[0]
  for (const invalid of [
    { ...registry, version: 2 }, { ...registry, upload: 'https://example.org/' }, { handlers: [], version: 1 },
    ...[{ provider: 'unknown' }, { hosts: ['unexpected.example.org'] }, { paths: ['/:board/.*'] },
      { paths: ['/:board/:board'] }, { paths: ['/:board/:unknown'] }, { script: 'ignored' },
      { paths: ['/https://example.org/'] }].map((edit) => ({ version: 1, handlers: [{ ...base, ...edit }] })),
  ]) assert.equal(employerBoard(cases[0][1], invalid), undefined)
})

test('only the static registry is requested, without account data or posting URL, then reused locally', async (t) => {
  let count = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    count++
    assert.equal(url.href, new URL('../workspace/board-handlers.json', import.meta.url).href)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.equal(options.body, undefined)
    assert.equal(options.headers, undefined)
    return Response.json(count === 1 ? { version: 2 } : registry)
  })
  await assert.rejects(findEmployerBoard(cases[0][1]))
  for (const [provider, input, url] of cases) assert.deepEqual(await findEmployerBoard(input), { provider, url })
  assert.equal(count, 2)
})
