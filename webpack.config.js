import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import webpack from 'webpack';
import CopyWebpackPlugin from 'copy-webpack-plugin';
// console.log('webpack.config.js');
// console.log(process.env)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);  
const DEV_SERVER_PORT = 3011;
const POPUP_CACHE_BUSTED_SCRIPTS = ['content_popup.js', 'popup.js'];
 
function buildHash(source) {
  const buffer = Buffer.isBuffer(source) ? source : Buffer.from(String(source));
  return crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
}

function compilationAssetHash(compilation, filename) {
  const asset = compilation.getAsset(filename);
  if (!asset) {
    throw new Error(`Expected Webpack asset ${filename} before cache-busting popup.html`);
  }

  return buildHash(asset.source.source());
}

function cacheBustedScriptUrl(filename, compilation) {
  return `${filename}?v=${compilationAssetHash(compilation, filename)}`;
}

function replaceScriptUrl(html, filename, nextUrl) {
  const escapedFilename = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const scriptSrcPattern = new RegExp(`(<script\\b[^>]*\\bsrc=)(["'])${escapedFilename}(?:\\?v=[a-f0-9]+)?\\2`);
  const nextHtml = html.replace(scriptSrcPattern, `$1"${nextUrl}"`);

  if (nextHtml === html) {
    throw new Error(`Expected popup.html to include script ${filename}`);
  }

  return nextHtml;
}

class PopupScriptCacheBustingPlugin {
  apply(compiler) {
    compiler.hooks.thisCompilation.tap('PopupScriptCacheBustingPlugin', (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: 'PopupScriptCacheBustingPlugin',
          stage: webpack.Compilation.PROCESS_ASSETS_STAGE_SUMMARIZE,
        },
        () => {
          const popupHtml = compilation.getAsset('popup.html');
          if (!popupHtml) {
            return;
          }

          const nextHtml = POPUP_CACHE_BUSTED_SCRIPTS.reduce(
            (html, filename) => replaceScriptUrl(html, filename, cacheBustedScriptUrl(filename, compilation)),
            String(popupHtml.source.source()),
          );

          compilation.updateAsset('popup.html', new webpack.sources.RawSource(nextHtml));
        },
      );
    });
  }
}

export default (env, argv) => {
  console.log('Env:', env);   // Custom environment variables passed with --env
  console.log('Argv:', argv); // Built-in Webpack flags like --mode
  const mode = argv.mode || 'development'; // Default to development mode
  return {
    entry: {
      popup: './client/components/App_Index.js',
      telegram: './client/telegram_worker.js',
    },
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: '[name].js',
      clean: true,
    },
    module: {
      rules: [
        {
          test: /\.(js|jsx)$/,
          exclude: /node_modules/,
          use: [
            'thread-loader', // This runs the loaders in parallel
            {
              loader: 'babel-loader',
              options: {
                cacheDirectory: true,
              },
            },
          ],
        },
        {
          test: /\.css$/,
          use: ['style-loader', 'css-loader'],
        },
        {
          test: /\.txt$/,
          use: 'raw-loader',
        },
        {
          test: /\.(png|jpe?g|gif|ico)$/,
          use: [
            {
              loader: 'file-loader',
              options: {
                name: '[path][name].[ext]',
                outputPath: 'images/',
              },
            },
          ],
        },
      ],
    },
    resolve: {
      extensions: ['.js', '.jsx'],
    },
    plugins: [
      new CopyWebpackPlugin({
        patterns: [
          {
            from: path.resolve(__dirname, 'client/pdf'),
            to: 'pdf',
            globOptions: { ignore: ['**/*.map', '**/source/**', '**/vendor/texlive/**'] },
            info: { minimized: true },
          },
          {
            from: path.resolve(__dirname, 'client/pdf/vendor/texlive/files.json.gz'),
            to: 'pdf/vendor/texlive/files.json.gz',
            info: { minimized: true },
          },
          {
            from: path.resolve(__dirname, 'node_modules/pdfjs-dist/build/pdf.worker.mjs'),
            to: path.resolve(__dirname, 'dist')
          }
        ]
      }),
      new CopyWebpackPlugin({
        patterns: [
          {
            from: path.resolve(__dirname, './client/components/app/content_popup.js'),
            to: path.resolve(__dirname, 'dist')
          },
          {
            from: path.resolve(__dirname, './static/workspace.html'),
            to: 'workspace/index.html'
          },
          {
            from: path.resolve(__dirname, './rsc/freejobapps.ico'),
            to: path.resolve(__dirname, 'dist')
          },
          ...[
            'image.png',
            'icon48.png',
            'icon128.png',
            'template_resume_compressed.png',
            'template_resume_expanded.png',
          ].map((filename) => ({
            from: path.resolve(__dirname, './rsc', filename),
            to: path.resolve(__dirname, 'dist/rsc', filename),
          }))
        ]
      }),
      new HtmlWebpackPlugin({
        filename: 'index.html',
        template: './static/index.html',
        inject: false,
      }),
      new HtmlWebpackPlugin({
        filename: 'popup.html',
        chunks: ['popup'],
        templateContent: `
          <!DOCTYPE html>
          <html lang="en">
          <head>
              <meta charset="UTF-8">
              <meta name="viewport" content="width=device-width, initial-scale=1.0">
              <link rel="icon" type="image/x-icon" href="./freejobapps.ico">
              <title>Free Job Apps</title>
              <script src='content_popup.js'></script>
              <meta title="Free Job Apps" />
          </head>
          <body>
              <div id="root"></div>
          </body>
          </html>
        `,
      }),  
      new PopupScriptCacheBustingPlugin(),
      new webpack.DefinePlugin({
        process: { 
          env: {
            WEBPACK_ENV: JSON.stringify(mode)
          } 
        } 
      }),
    ],
    devtool: mode === 'development' ? 'cheap-module-source-map' : false,
    devServer: { 
      watchFiles: ['client/**/*', 'static/index.html'],
      static: { 
        directory: './',
        watch: false
      }, 
      compress: true,
      port: DEV_SERVER_PORT,
      hot: true,
      client: {
        webSocketURL: `ws://localhost:${DEV_SERVER_PORT}/ws`,
      },
      devMiddleware: {
        writeToDisk: true, // This ensures assets are written to disk
      },
    },
    cache: false,
    optimization: {
      splitChunks: false,  // Disable code splitting
      runtimeChunk: false,  // Ensure a single output file
    }, 
  }
};
