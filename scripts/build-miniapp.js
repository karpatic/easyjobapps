// Independent entry point. Never add the Telegram SDK to the extension bundle.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import webpack from 'webpack'

const args = process.argv.slice(2)
const practice = args.includes('--practice')
const paths = args.filter(arg => arg !== '--practice')
if (paths.length > 1 || paths.some(arg => arg.startsWith('-'))) throw Error('Expected [output directory] [--practice]')
const dest = resolve(paths[0] || (practice ? 'packages/practice' : 'packages/miniapp'))
const scratch = await mkdtemp(join(tmpdir(), 'fja-mini-'))
const sdk = '<script src="https://telegram.org/js/telegram-web-app.js?65"></script>'
const read = file => readFile(file, 'utf8')
try {
  await new Promise((done, reject) => {
    webpack({
      entry: './miniapp/app.jsx',
      plugins: [new webpack.DefinePlugin({ __FJA_PRACTICE__: JSON.stringify(practice) })],
      output: { path: scratch, filename: 'app.js' },
      mode: 'production',
      devtool: false,
      module: {
        rules: [{ test: /\.jsx$/, use: { loader: 'babel-loader', options: {
          babelrc: false, configFile: false, presets: ['@babel/preset-react'],
        } } }],
      },
    }, (error, stats) => {
      if (error) reject(error)
      else if (stats.hasErrors()) reject(new Error(stats.toString({ all: false, errors: true })))
      else done()
    })
  })
  const css = await read('miniapp/app.css') + (practice ? await read('miniapp/practice.css') : '')
  const js = (await read(join(scratch, 'app.js')))
    .replace('/*! For license information please see app.js.LICENSE.txt */', '')
  const attribution = await read(join(scratch, 'app.js.LICENSE.txt'))
  const notices = await Promise.all(['react', 'react-dom', 'scheduler', 'object-assign'].map(name => read('node_modules/' + name + '/license').catch(() => read('node_modules/' + name + '/LICENSE'))))
  const page = (await read('miniapp/index.html'))
    .replace('/* app-styles */', () => css)
    .replace('/* app-code */', () => ('/*! Free Job Apps, GPL-3.0-or-later\n' + notices.join('\n') + '\n*/\n' + attribution + '\n' + js).replace(/<\/script/ig, '<\\/script'))
  await mkdir(dest, { recursive: true })
  const [telegramFile, browserFile] = practice ? ['practice-telegram.html', 'practice.html'] : ['index.html', 'offline.html']
  await writeFile(join(dest, telegramFile), page.replace('<!-- telegram-sdk -->', sdk))
  await writeFile(join(dest, browserFile), page.replace('<!-- telegram-sdk -->', ''))
  console.log('Wrote', telegramFile, 'and', browserFile, 'in', dest)
} finally {
  await rm(scratch, { recursive: true, force: true })
}
