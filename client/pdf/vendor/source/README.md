# Corresponding source archives

This directory accompanies the redistributed copyleft WebAssembly binaries; it is not loaded by the PDF runtime.

- `pandoc-3.11-source.tar.gz` is the complete Pandoc 3.11 upstream Git tag, including its WebAssembly build files and patches.
- `swiftlatex-912068d6f746a58c210eec69053ef72e2ed60b4c-source.tar.gz` is the complete SwiftLaTeX source tree at the exact commit used by release `v20022022`.

Archive hashes, binary hashes, modifications, upstream locations, and license paths are documented in `../THIRD_PARTY_NOTICES.md`. Free Job Apps packaging excludes these archives from the executable `dist/pdf` assets and includes them in the extension's `SOURCE/client/pdf/vendor/source` corresponding-source tree.
