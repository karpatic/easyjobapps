import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(file, 'utf8')

test('development reload port is project-local and consistent', () => {
  const packageJson = JSON.parse(read('package.json'))
  const webpackSource = read('webpack.config.js')
  const serviceWorkerSource = read('client/components/service-worker.js')
  const readmeSource = read('README.md')
  const agentDocsSource = read('agent_sidepanel_architecture.md')
  const architectureDocsSource = read('docs/dual-use-architecture.md')

  assert.equal(packageJson.scripts.start, 'webpack serve --config webpack.config.js --mode development')
  assert.match(webpackSource, /const DEV_SERVER_PORT = 3011/)
  assert.match(webpackSource, /port: DEV_SERVER_PORT/)
  assert.match(webpackSource, /webSocketURL: `ws:\/\/localhost:\$\{DEV_SERVER_PORT\}\/ws`/)
  assert.match(serviceWorkerSource, /const DEV_WEBPACK_SOCKET = 'ws:\/\/localhost:3011\/ws'/)
  assert.match(serviceWorkerSource, /function watchWebpackBuilds\(\)/)
  assert.match(serviceWorkerSource, /chrome\.runtime\.reload\(\)/)
  assert.match(readmeSource, /port `3011`/)
  assert.match(agentDocsSource, /port `3011`/)
  assert.match(architectureDocsSource, /port `3011`/)

  for (const source of [
    webpackSource,
    serviceWorkerSource,
    readmeSource,
    agentDocsSource,
    architectureDocsSource,
  ]) {
    assert.doesNotMatch(source, /3001/)
  }
})

test('packaged output includes only Workspace assets and omits the development WebSocket reload loop', () => {
  const output = spawnSync(process.execPath, ['output.js'], {
    encoding: 'utf8',
  })
  assert.equal(output.status, 0, output.stderr || output.stdout)

  const assets = [
    'app.js', 'apple-touch-icon.png', 'board-handlers.json', 'boards.js',
    'device-apply.js', 'device-panel.js', 'device-recruitee.js', 'direct.js', 'extension.js', 'flight.svg', 'home.js',
    'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'index.html', 'install.js',
    'manifest.webmanifest', 'merge.js', 'peer.js', 'store.js', 'style.css', 'sw.js',
    'sync.js', 'team.js', 'work.js',
  ]
  for (const dir of ['output/workspace', 'output/SOURCE/workspace']) {
    assert.deepEqual(readdirSync(dir).sort(), assets)
    for (const file of assets)
      assert.deepEqual(readFileSync(dir + '/' + file), readFileSync('workspace/' + file), dir + '/' + file)
  }
  for (const file of ['client/table.js', 'client/profile_storage.js', 'shared/job_transfer.js', 'miniapp/portable.js']) {
    assert.equal(read('output/' + file), read(file))
  }

  const sourceWorker = read('client/components/service-worker.js')
  const outputWorker = read('output/client/components/service-worker.js')

  assert.match(sourceWorker, /const DEV_WEBPACK_SOCKET = 'ws:\/\/localhost:3011\/ws'/)
  assert.match(sourceWorker, /function watchWebpackBuilds\(\)/)
  assert.doesNotMatch(outputWorker, /localhost:3011/)
  assert.doesNotMatch(outputWorker, /DEV_WEBPACK_SOCKET/)
  assert.doesNotMatch(outputWorker, /watchWebpackBuilds/)
  assert.doesNotMatch(outputWorker, /Development reload/)
  assert.doesNotMatch(outputWorker, /chrome\.runtime\.reload\(\)/)
})

test('service-worker fetch logging does not print request headers or Authorization', () => {
  const serviceWorkerSource = read('client/components/service-worker.js')
  const fetchDataSource = serviceWorkerSource.split('const fetchData = async (req) => {')[1]?.split('// Development reload loop')[0]

  assert.ok(fetchDataSource)
  assert.match(fetchDataSource, /FreeJobModels\.headers\(ai\.key\)/)
  assert.doesNotMatch(fetchDataSource, /console\.(?:log|debug|info|warn|error)\([^)]*(?:headers|Authorization|fetchOptions\.headers|Bearer|openaikey)/i)
})
