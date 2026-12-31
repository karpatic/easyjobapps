import fs from 'fs';
import path from 'path';

// Define the manifest path
const manifestPath = './manifest.json';

// Load and parse the manifest file
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

// Define the base output directory
const outputDir = './output';

// Recreate the packaged output so stale files from older manifests cannot linger.
if (fs.existsSync(outputDir)) {
    fs.rmSync(outputDir, { recursive: true, force: true });
}
fs.mkdirSync(outputDir, { recursive: true });

// Helper function to copy files while preserving folder structure
function copyFileWithStructure(srcPath, destPath) {
    const destDir = path.dirname(destPath);
    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }
    fs.copyFileSync(srcPath, destPath);
}

function copyServiceWorkerForPackage(srcPath, destPath) {
    const marker = '// Development reload loop';
    const source = fs.readFileSync(srcPath, 'utf8');
    const markerIndex = source.indexOf(marker);
    const packagedSource = markerIndex === -1
        ? source
        : `${source.slice(0, markerIndex).trimEnd()}\n`;
    const destDir = path.dirname(destPath);
    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }
    fs.writeFileSync(destPath, packagedSource);
}

// Helper function to recursively copy a directory
function copyDirectoryRecursive(srcDir, destDir) {
    if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
    }
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });

    for (const entry of entries) {
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);

        if (entry.isDirectory()) {
            copyDirectoryRecursive(srcPath, destPath);
        } else if (entry.isFile() && !entry.name.endsWith('.zip')) {
            // TeX font maps are part of the compiler source, unlike Webpack source maps.
            if (entry.name.endsWith('.map') && path.normalize(srcDir) !== path.normalize('client/pdf/vendor/texlive')) continue;
            copyFileWithStructure(srcPath, destPath);
        }
    }
}

function copyRuntimeResources() {
    const resourceDir = './rsc';
    if (!fs.existsSync(resourceDir)) return;

    const allowed = new Set([
        '.ico',
        '.png',
        '.txt',
    ]);

    for (const entry of fs.readdirSync(resourceDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!allowed.has(path.extname(entry.name))) continue;
        copyFileWithStructure(
            path.join(resourceDir, entry.name),
            path.join(outputDir, 'rsc', entry.name),
        );
    }
}

// Workspace is an unbundled extension page. Only ship its browser entry points
// and local profile helpers, never a development server or a whole working tree.
function copyWorkspace() {
    const assets = [
        'index.html', 'app.js', 'home.js', 'flight.svg', 'style.css', 'merge.js', 'peer.js', 'direct.js',
        'store.js', 'extension.js', 'sync.js', 'sw.js', 'team.js', 'work.js', 'boards.js', 'board-handlers.json',
        'install.js', 'manifest.webmanifest', 'apple-touch-icon.png',
        'device-apply.js', 'device-panel.js', 'device-recruitee.js',
        'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
    ];
    for (const file of assets) {
        const src = path.join('workspace', file);
        copyFileWithStructure(src, path.join(outputDir, src));
        copyFileWithStructure(src, path.join(outputDir, "SOURCE", src));
    }
    for (const file of ['client/table.js', 'client/profile_storage.js', 'shared/job_transfer.js', 'miniapp/portable.js',
        'client/career_pdf.js', 'shared/career.js']) {
        copyFileWithStructure(file, path.join(outputDir, file));
    }
}

function copyCorrespondingSource() {
    const sourceOutputDir = path.join(outputDir, 'SOURCE');

    for (const directory of ['client', 'shared', 'rsc', 'static']) {
        copyDirectoryRecursive(`./${directory}`, path.join(sourceOutputDir, directory));
    }
    copyFileWithStructure('./miniapp/portable.js', path.join(sourceOutputDir, 'miniapp/portable.js'));

    for (const file of ['.babelrc', 'manifest.json', 'package.json', 'package-lock.json', 'webpack.config.js', 'output.js', 'LICENSE', 'SOURCE.md']) {
        copyFileWithStructure(`./${file}`, path.join(sourceOutputDir, file));
    }

    copyFileWithStructure('./SOURCE.md', path.join(sourceOutputDir, 'README.md'));
    copyFileWithStructure('./docs/workspace.md', path.join(sourceOutputDir, 'docs/workspace.md'));
}

// Function to process files from the manifest
function processManifest() {
    // Copy icons
    if (manifest.icons) {
        for (const size in manifest.icons) {
            const srcPath = path.join('./', manifest.icons[size]);
            const destPath = path.join(outputDir, manifest.icons[size]);
            copyFileWithStructure(srcPath, destPath);
        }
    }

    // Copy side panel path
    if (manifest.side_panel && manifest.side_panel.default_path) {
        const srcPath = path.join('./', manifest.side_panel.default_path);
        const destPath = path.join(outputDir, manifest.side_panel.default_path);
        copyFileWithStructure(srcPath, destPath);
    }

    // Copy background service worker
    if (manifest.background && manifest.background.service_worker) {
        const srcPath = path.join('./', manifest.background.service_worker);
        const destPath = path.join(outputDir, manifest.background.service_worker);
        copyServiceWorkerForPackage(srcPath, destPath);
    }

    // Copy content scripts
    if (manifest.content_scripts) {
        manifest.content_scripts.forEach(script => {
            if (script.js) {
                script.js.forEach(jsFile => {
                    const srcPath = path.join('./', jsFile);
                    const destPath = path.join(outputDir, jsFile);
                    copyFileWithStructure(srcPath, destPath);
                });
            }
        });
    }

    // Copy the manifest itself
    copyFileWithStructure(manifestPath, path.join(outputDir, 'manifest.json'));

    // Copy the project license into the extension package root
    copyFileWithStructure('./LICENSE', path.join(outputDir, 'LICENSE'));

    // Copy the entire dist directory
    const distDir = './dist';
    const distOutputDir = path.join(outputDir, 'dist');
    if (fs.existsSync(distDir)) {
        copyDirectoryRecursive(distDir, distOutputDir);
    } else {
        console.warn('Dist directory not found, skipping.');
    }

    copyWorkspace();
    copyRuntimeResources();
    copyCorrespondingSource();
}

// Start the process
processManifest();

console.log('Files copied successfully.');
