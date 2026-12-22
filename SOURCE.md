# Free Job Apps corresponding source

This directory contains the preferred source form for the GPL-3.0-or-later Free Job Apps extension distributed in this ZIP.

To rebuild it:

1. Install Node.js 20 or newer.
2. Run `npm ci` in this directory.
3. Run `npm run build`.

The rebuilt extension files are written to `dist/`. The installable runtime is at the ZIP root; this `SOURCE/` directory exists so recipients can inspect, modify, and rebuild the distributed version.

The complete Free Job Apps license is in `LICENSE`. Private use and modification do not require redistribution. If you distribute copies or modified versions, preserve applicable notices, provide corresponding source, and license the covered work under GPL-3.0-or-later.

The local PDF runtime includes redistributed copyleft WebAssembly binaries. Their exact corresponding-source archives are in `client/pdf/vendor/source/`, and versions, hashes, modifications, upstream locations, and third-party licenses are recorded in `client/pdf/vendor/THIRD_PARTY_NOTICES.md`. These archives are deliberately excluded from executable `dist/pdf` assets but included in this `SOURCE/` tree by the packaging process.
