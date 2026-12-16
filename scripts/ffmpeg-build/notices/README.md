# Notice-only files

Licence texts for code that is linked into a binary but is not a source archive in `sources.lock`.
`scripts/bundle-ffmpeg.mjs` copies them into `bin/win/licences/` and checks each SHA-256 first.

- `mingw-w64-COPYING`: the mingw-w64 runtime (CRT and headers). Copied unchanged from the Homebrew
  `mingw-w64` 14.0.0_3 install (`COPYING`), the toolchain that builds the Windows ffmpeg.exe.
- `winpthreads-COPYING`: winpthreads. Homebrew does not install this file, so it is the unchanged
  `mingw-w64-libraries/winpthreads/COPYING` from tag v14.0.0 of https://github.com/mingw-w64/mingw-w64.

If the toolchain version changes, replace both files and the pins in `NOTICE_ONLY` in the script.
