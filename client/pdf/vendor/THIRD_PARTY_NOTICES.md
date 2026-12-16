# Browser-local PDF third-party notices

Free Job Apps runs its PDF compiler entirely in the browser. The runtime under this directory is redistributed with the following upstream components. No compiler input is uploaded to these projects or to a PDF service.

## Pandoc 3.11 WebAssembly

- Upstream: <https://github.com/jgm/pandoc/releases/tag/3.11>
- Release artifact: `pandoc-3.11.wasm.zip`, SHA-256 `bd856c19094f5333ee92f239dd93d288a05429f1d957efef1c37e7bb97ac14bd`
- Redistributed gzip: `pandoc/pandoc.wasm.gz`, SHA-256 `3e8da5d9adba2dd8673a13ceea9f1cd9d01aa649d0843f040556ffef9b07a9ea`
- License and copyright notices: `pandoc/COPYING.md` and `pandoc/COPYRIGHT`
- JavaScript interface license: `pandoc/LICENSE-JS`
- Corresponding source: `source/pandoc-3.11-source.tar.gz`, SHA-256 `61d05e7fc57e995a61367bee1bb73a8bb278cda3c787b7e4e27b30037e17aeed`

The corresponding-source archive is the complete upstream tag, including the `wasm/` build files and patches. Free Job Apps changes only the checked-in JavaScript loader so the official binary is read from the packaged gzip instead of a remote URL; that modified loader is present as `pandoc/pandoc.js`.

## SwiftLaTeX PDFTeX WebAssembly

- Upstream release: <https://github.com/SwiftLaTeX/SwiftLaTeX/releases/tag/v20022022>
- Upstream commit: `912068d6f746a58c210eec69053ef72e2ed60b4c`
- Release archive SHA-256: `cf5535ffe9cdf42f7c4522e96bba4d33db10c418a7ceb24e5d80504be7de7150`
- Redistributed binary: `swiftlatex/swiftlatexpdftex.wasm`, SHA-256 `154d08cbb298191cefe1bdd9e47a909d60fc7a96fce5f2319bfc6878c5b61cf1`
- License: GNU Affero General Public License version 3, in `swiftlatex/LICENSE`
- Corresponding source: `source/swiftlatex-912068d6f746a58c210eec69053ef72e2ed60b4c-source.tar.gz`, SHA-256 `7839b1bee53dd6d67431baabec4a04922fa05ca575d123b502a07504967f3c03`

The corresponding-source archive includes the PDFTeX/WebAssembly bridge, engine sources, build files, and upstream license at the exact commit used by the release. Free Job Apps adds `swiftlatex/local-worker.js`, which replaces SwiftLaTeX's package-network hooks with a fail-closed bundled filesystem; that modification is distributed here in source form.

## Browser WASI shim

The Pandoc interface uses `@bjorn3/browser_wasi_shim` 0.3.0. Its source JavaScript is under `pandoc/wasi/`. It is available under MIT or Apache-2.0; the complete texts are `pandoc/LICENSE-MIT` and `pandoc/LICENSE-APACHE`.

## TeX Live runtime files and fonts

The bundled TeX files are selected from the TeX Live 2020 final archive and the format-matched LaTeX3 backend release. Per-package download URLs and SHA-256 hashes are in `texlive-provenance.json`; per-file hashes are in `texlive/manifest.json`. Most TeX package files are their own preferred editable source and carry their license headers. `texlive/lppl.tex` contains the LaTeX Project Public License text.

Computer Modern Type 1 fonts come from the TeX Live `amsfonts` package under the SIL Open Font License 1.1, reproduced in `texlive-licenses/amsfonts-OFL.txt`. Their editable METAFONT sources are included in `texlive/` from the TeX Live `cm` package. The few bundled PK fonts are generated METAFONT output; their source and generation provenance is recorded in `texlive-provenance.json`.

The SwiftLaTeX format file is pinned to SwiftLaTeX/Texlive-Ondemand commit `cc2146e220658f5ee0f8643355252ae0995fbc98`. The editable `.tex`, `.sty`, `.cls`, `.def`, `.mf`, map, and font inputs needed by the supported templates are distributed alongside it.
