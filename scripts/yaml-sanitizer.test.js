import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { sanitizeYamlForPandoc } from '../shared/yaml_sanitizer.js'

const malformedResumeYaml = `---
name: Jane Applicant
summary: Experienced engineer
jobs:
  - "jobtitle: Senior Engineer"
    company: Acme Labs
    startdate: 2021
    enddate: Present
    items:
      - "Platform modernization:"
        - Reduced build time by 40 percent
        - Improved onboarding reliability
---`

const sanitizedResumeYaml = `---
name: Jane Applicant
summary: Experienced engineer
jobs:
  - jobtitle: Senior Engineer
    company: Acme Labs
    startdate: 2021
    enddate: Present
    items:
      - "Platform modernization: Reduced build time by 40 percent; Improved onboarding reliability"
---`

const pandocAvailable = () => spawnSync('pandoc', ['--version'], { encoding: 'utf8' }).status === 0

const runPandoc = (yamlText) => {
  const directory = mkdtempSync(join(tmpdir(), 'freejobapps-yaml-'))
  const markdownPath = join(directory, 'resume.md')
  const templatePath = join(directory, 'template.tex')

  try {
    writeFileSync(markdownPath, yamlText)
    writeFileSync(templatePath, '$body$\n')
    return spawnSync('pandoc', [markdownPath, '--template', templatePath, '-t', 'latex'], {
      encoding: 'utf8',
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('sanitizes the quoted object-list and nested scalar-list YAML class', () => {
  assert.equal(sanitizeYamlForPandoc(malformedResumeYaml), sanitizedResumeYaml)
})

test('preserves normal jobs object entries while sanitizing scalar item bullets', () => {
  const rawYaml = `---
jobs:
  - jobtitle: Senior Engineer
    company: Acme Labs
    items:
      - Built APIs: integrated partner systems
---`

  assert.equal(
    sanitizeYamlForPandoc(rawYaml),
    `---
jobs:
  - jobtitle: Senior Engineer
    company: Acme Labs
    items:
      - "Built APIs: integrated partner systems"
---`,
  )
})

test('sanitized resume YAML passes the Pandoc metadata parser', { skip: !pandocAvailable() && 'pandoc is not installed' }, () => {
  const malformedResult = runPandoc(malformedResumeYaml)
  assert.notEqual(malformedResult.status, 0)
  assert.match(malformedResult.stderr, /did not find expected '-' indicator/)

  const sanitizedResult = runPandoc(sanitizeYamlForPandoc(malformedResumeYaml))
  assert.equal(sanitizedResult.status, 0, sanitizedResult.stderr)
})
