# src/bin

This folder is copied into the panel at build time (`copyAssets` in `cep.config.ts`). It must exist so `npm run build` works in a fresh clone. Everything here except this file is ignored by git.

What goes here, and how it gets here:

- `mac/vfr-addmeta`: the Mac metadata helper, built from `native/addmeta.swift`, signed and notarized. Run `npm run build:addmeta` (Mac only).
- FFmpeg (`mac/arm64/ffmpeg`, `mac/x64/ffmpeg`, `win/ffmpeg.exe`): added by `scripts/bundle-ffmpeg.mjs`, which `npm run release:package` runs. It comes from your own FFmpeg build; see `scripts/ffmpeg-build/README.md`. It must be the GPL v3 build with x264 and x265. HEVC falls back to libx265 wherever the hardware is not an option and Smaller, slower always uses it. x264 is included but the panel doesn't use it today (`REQUIRED_FFMPEG` in `scripts/release-checks.mjs`). Each binary sits beside `COPYING.GPLv3`, `FFMPEG-NOTICE.txt`, `SOURCES.txt`, `build-info.txt` and a `licences/` folder with the copyright and licence files of every component built into it (FFmpeg, x264, x265, dav1d, and on Windows libvpl, the NVIDIA and AMD headers, and the statically linked mingw-w64 runtime and winpthreads). The bundle step stops if one is missing.

A plain `npm run build` works without these files. The panel it makes has no FFmpeg and no metadata helper, so conforming and metadata writing will not work until they are added. Use `npm run release:package` to make a complete package.
