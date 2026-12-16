# Building the bundled FFmpeg

`build.sh` builds the FFmpeg that the panel bundles from pinned source archives, so each binary and its complete corresponding source match exactly. The builds the panel used before (Martin Riedl on Mac, gyan.dev on Windows) don't publish the sources of the libraries inside them. Decision made 2026-12-06.

The panel uses these parts of FFmpeg (`src/shared/conform/encode.ts`, `src/js/lib/ffmpeg.ts`):

- Encoders: libx265, prores_ks. On the Mac also hevc and prores_videotoolbox. On Windows also hevc_nvenc, hevc_amf and hevc_qsv. The build also has libx264, and the hardware frameworks build FFmpeg's hardware H.264 encoders. The panel makes no H.264 today and doesn't use them; x264 stays in case it is wanted again.
- Audio stream copy, `-map`, `-map_metadata`, `-movflags`, `-progress pipe:1`, the MOV and MP4 muxers and demuxers, the H.264, HEVC, ProRes, AAC and PCM decoders, and AV1 through libdav1d (FFmpeg's own AV1 decoder only works with a hardware decoder, so without dav1d an AV1 file such as an OBS capture can't be read), the `fps`, `scale`, `format` and `setparams` filters.
- No ffprobe, no ffplay, no network.

FFmpeg's encoders, decoders, muxers, demuxers and filters are left at their defaults.

## What you need

Homebrew provides tools only. No Homebrew library is ever linked.

```sh
brew install cmake nasm pkgconf meson ninja
brew install mingw-w64        # only for win-x64
xcode-select --install        # Apple clang, make, codesign, notarytool
```

For `sign-mac`: a Developer ID Application certificate in the login keychain, and a notarytool keychain profile named `AC_PASSWORD`. Name the identity in `VFR_SIGN_IDENTITY`, or put it on the first line of `scripts/signing.local` (untracked and gitignored; it is not part of the recipe or the source tar), written as Keychain Access shows it:

```text
Developer ID Application: Your Name (TEAMID)
```

The team ID is the part in parentheses. `sign-mac` stops and says so when neither is set.

If you would rather not install meson and ninja with Homebrew, make a Python venv at `<build root>/tools` (`python3 -m venv tools && tools/bin/pip install meson ninja`). `build.sh` puts `<build root>/tools/bin` first on `PATH` when that folder exists.

The build runs on an Apple Silicon Mac. `mac-arm64` has to run from a native arm64 shell, not under Rosetta.

## Steps

```sh
scripts/ffmpeg-build/build.sh download     # fetch and verify the sources, nothing else
scripts/ffmpeg-build/build.sh mac-arm64    # native
scripts/ffmpeg-build/build.sh mac-x64      # cross-compiled with clang -arch x86_64
scripts/ffmpeg-build/build.sh win-x64      # cross-compiled with mingw-w64
scripts/ffmpeg-build/build.sh all          # the three above
scripts/ffmpeg-build/build.sh sign-mac     # Developer ID signature, notarization, checks
scripts/ffmpeg-build/build.sh sources      # the corresponding-source tarball
scripts/ffmpeg-build/build.sh clean        # removes <build root>/work only
```

`JOBS=4 build.sh ...` overrides the make job count (default: the core count).

## Build root

Everything the build writes lives under one build root. x264's Makefile, x265 and FFmpeg's `configure` don't quote paths, so the root must not have a space anywhere in its path. If the repo sits in a folder whose path has a space, set `FFMPEG_BUILD_ROOT` or use the default below.

| Setting | Build root |
|---|---|
| `FFMPEG_BUILD_ROOT=<dir>` set | that folder (made if missing, turned into an absolute path) |
| not set, repo path has a space | `$HOME/.cache/vfr-scanner-ffmpeg` |
| not set, repo path has no space | `<repo>/build/ffmpeg` |

If the resulting path has a space, the script stops before doing anything and says so. Every command ends by printing the build root and the `out/` folder (`Output: ...`).

```sh
FFMPEG_BUILD_ROOT="$HOME/ffmpeg-build" scripts/ffmpeg-build/build.sh mac-arm64
```

Use the same `FFMPEG_BUILD_ROOT` for every step (`sign-mac` and `sources` read `out/` from it). Inside the build root, the folders are:

| Folder | Holds |
|---|---|
| `sources/` | the verified source archives |
| `work/<target>/` | unpacked sources, build trees, the install prefix, `logs/` (one log per step) |
| `out/<target>/` | `ffmpeg` or `ffmpeg.exe`, `version.txt`, `configure-line.txt`, `toolchain.txt`, `build-info.txt` |
| `out/SOURCES.txt` | every source archive with its URL, SHA-256 and licence |
| `out/ffmpeg-corresponding-source-<ffmpeg version>.tar` | what gets published with each release |

`version.txt` is the output of `ffmpeg -version` for the Mac builds. The Windows binary can't run here, so its `version.txt` has the same first and `configuration:` lines taken from the build (that is the format `scripts/bundle-ffmpeg.mjs` reads). `mac-x64` runs under Rosetta if it is installed.

## What each build does

1. Downloads the archives it needs and checks every SHA-256 against `sources.lock`. A mismatch stops the build and keeps the bad file as `<name>.mismatch`.
2. Builds the libraries into a private prefix, `work/<target>/prefix`, and points pkg-config at that prefix only:
   - x264 with all bit depths and chroma formats (`--bit-depth=all`).
   - x265 as one 8, 10 and 12 bit library: 12 bit and 10 bit libraries first, then the 8 bit one linking them, then the three archives merged (x265's own multilib recipe).
   - dav1d (the AV1 decoder) as a static library with meson and ninja: native for `mac-arm64`, and a generated meson cross file for `mac-x64` (`clang -arch x86_64`) and `win-x64` (mingw-w64). No command line tool, tests or docs.
   - Windows only: nv-codec-headers (`make install`), the AMF headers (copied to `include/AMF`), and libvpl as a static library.
3. Configures FFmpeg with `--enable-gpl --enable-version3 --enable-static --disable-shared --disable-autodetect --disable-doc --disable-ffplay --disable-ffprobe --disable-network --enable-libx264 --enable-libx265 --enable-libdav1d`, plus:
   - Mac: `--enable-videotoolbox --enable-audiotoolbox`. Deployment target macOS 11.0 (arm64) and 10.15 (x64).
   - Windows: `--enable-ffnvcodec --enable-nvenc --enable-amf --enable-libvpl --enable-d3d11va --enable-mediafoundation`, linked with `-static -static-libgcc -static-libstdc++` (winpthreads goes in statically with `-static`). QSV needs libvpl and d3d11va. AMF needs only the headers, and NVENC only the nv-codec headers; the driver DLLs are loaded at run time.
   - The exact argument list is saved in `out/<target>/configure-line.txt`.
4. Checks what configure turned on (including the libdav1d decoder): every encoder, decoder, muxer, demuxer and filter in the list above has to be there (read from `config_components.h`, so it works for the Windows cross build too).
5. Audits the binary. Mac: `otool -L` may show only `/usr/lib` and `/System/Library`, and the binary may not mention a Homebrew path. Windows: no `lib*.dll`, libgcc, libstdc++ or winpthread DLL imports.
6. Runs the Mac binaries (arm64 natively, x64 under Rosetta). First it checks that `-decoders` lists libdav1d (this build has no AV1 encoder, so it can't make an AV1 clip itself). Then a ProRes 4:2:2 10-bit source with PCM audio, then libx264 (4:2:0 8-bit, 4:2:2 10-bit), libx265 (4:2:0 8 and 10-bit, 4:2:2 10-bit, 4:2:0 12-bit), prores_ks and the HEVC and ProRes VideoToolbox encoders, each with `-map`, `-map_metadata`, audio copy, `-movflags +faststart`, `-progress pipe:1` and the fps, scale and format filters, then decodes every result. A failed software encode stops the build. A VideoToolbox encode that can't run in the current session only warns. An AAC-in-MP4 round trip is part of it.

`build.sh` records a digest of its recipe (every file here except README files and `notices/`) in `work/<target>/stamps/recipe.digest`. When the recipe changed since the last build of a target, or no digest was recorded, it drops that target's finished-library stamps and builds every library again.

`out/<target>/build-info.txt` lists the SHA-256 of each recipe file the binary was built with (`build.sh` and `sources.lock` today) and the SHA-256 of the binary itself (`binary:`). A target build deletes the old file when it starts and writes the new one last, after the smoke test passes, so a build that fails leaves no build-info.txt. `sign-mac` changes the binary, so it records the signed binary's hash in the file. `scripts/release-checks.mjs` requires it to match the repo and the recipe inside the corresponding-source tar, and `scripts/bundle-ffmpeg.mjs` copies it into the bundle. The release check also hashes the binary and compares it with the `binary:` line. A binary built before a change to either file, or one that is not the one build-info.txt was written for, fails the release check until `build.sh <target>` (and `sign-mac` on the Mac) is run again. The check also reads each `version.txt` and requires every `--enable-*` flag `build.sh` uses for that target (libx264, libx265, libdav1d, and on Windows the hardware encoder flags).

## sign-mac

`build.sh sign-mac [mac-arm64|mac-x64|all]` (default `all`). A binary that is already signed with the Developer ID identity, has the hardened runtime flag and passes the notarized requirement is not signed or submitted again; it still gets the checks.

For each Mac binary in `out/` that needs it: `codesign --options runtime --timestamp` with the Developer ID identity, a zip made with `ditto`, `xcrun notarytool submit --keychain-profile AC_PASSWORD --wait` (or an App Store Connect API key when `NOTARY_KEY`, `NOTARY_KEY_ID` and `NOTARY_ISSUER` are set), then checks: `codesign --verify --strict`, the hardened runtime flag, the team ID from the identity, `codesign --test-requirement="=notarized"`, `spctl`, the architectures, and a run of `-version`. If Apple rejects the build, the script prints Apple's log.

`spctl --assess` often says a bare command line tool "does not seem to be an app". That is not a failure. The notarized requirement check is the one that decides. A bare binary can't be stapled, so Gatekeeper looks the ticket up online on first run.

After signing, copy the binary as it is. Stripping or editing it breaks the signature. Each architecture stays its own file (a universal file loses the notarization, see NEXT_STEPS 0.5.3).

## Corresponding source (the GPL part)

`build.sh sources` writes `<build root>/out/ffmpeg-corresponding-source-<ffmpeg version>.tar` holding the exact archives from `sources/`, this folder (`scripts/ffmpeg-build/`), `SOURCES.txt` and `licenses/COPYING.GPLv3`. It is laid out like the repo, so unpacking it to a path with no spaces and running `scripts/ffmpeg-build/build.sh mac-arm64` there finds the archives already in place and verifies them. If the unpack folder has a space in its path, set `FFMPEG_BUILD_ROOT` to the unpacked `build/ffmpeg` folder.

Publish that tar with every release that ships these binaries, and put its URL in the `--source-url` of `scripts/bundle-ffmpeg.mjs`. Run `sources` after the pins or the script change, so the tar and the binaries come from the same recipe.

`bundle-ffmpeg.mjs` also copies each component's own licence or copyright notice out of its source archive, into a `licences/` folder beside each binary (see the next section), so the notices travel with the binaries and not only with the source tar.

Linked statically into the Windows binary besides the libraries above: libgcc and libstdc++ (GCC Runtime Library Exception), and the mingw-w64 C runtime and winpthreads (permissive licences). They come from Homebrew's mingw-w64 compiler, which is a tool here. The compiler version is in `out/win-x64/toolchain.txt`.

## Putting a build into the panel

```sh
OWN=~/.cache/vfr-scanner-ffmpeg/out
URL=https://github.com/Greenysmac/vfr-fixer/releases
node scripts/bundle-ffmpeg.mjs mac --own-build "$OWN" --arch arm64 --out dist/cep --source-url "$URL"
node scripts/bundle-ffmpeg.mjs mac --own-build "$OWN" --arch x64 --out dist/cep --source-url "$URL"
node scripts/bundle-ffmpeg.mjs win --own-build "$OWN" --out dist/cep --source-url "$URL"
```

`OWN` is the build root's `out` folder (`~/.cache/vfr-scanner-ffmpeg/out` when the repo path has a space; otherwise `build/ffmpeg/out`). With `--own-build` the script reads `<target>/ffmpeg` (or `ffmpeg.exe`) and `<target>/version.txt` and `<target>/build-info.txt` from it, where the target is `mac-arm64`, `mac-x64` or `win-x64`. It writes the binary, `COPYING.GPLv3`, `FFMPEG-NOTICE.txt`, a copy of `SOURCES.txt` and `build-info.txt` into `bin/mac/<arch>/` or `bin/win/`. The notice names the corresponding-source tar published at `--source-url`, then lists the components for that target from `SOURCES.txt` with their licence, SHA-256 and original URL. A nonfree build is refused.

It also copies the licence and copyright files of every component listed for the target in `SOURCES.txt` into `licences/<component>-<file>` beside the binary, reading them from the archives in `<build root>/sources` (override with `--sources-dir`; each archive's SHA-256 is checked against `SOURCES.txt` first). FFmpeg contributes `LICENSE.md` and its COPYING files, x264 `COPYING` and `AUTHORS`, x265 and dav1d `COPYING`, libvpl `LICENSE`. nv-codec-headers and the AMF headers ship no licence file, only a notice at the top of each header, so `<component>-NOTICES.txt` holds those notices, copied unchanged and grouped by identical text. `FFMPEG-NOTICE.txt` lists every file. The bundle stops with nothing written if a component has no entry in `LICENCE_SPECS` in `scripts/bundle-ffmpeg.mjs`, an archive is missing or doesn't match, or a licence file or header notice is missing. When you add a source to `sources.lock`, add its entry there. The Windows bundle gets `SOURCES.txt` as the Mac ones do. The Windows bundle also gets `licences/mingw-w64-COPYING` and `licences/winpthreads-COPYING`, the notices for the mingw-w64 runtime and winpthreads that ffmpeg.exe links statically. They are committed in `scripts/ffmpeg-build/notices/` (see its README) and pinned by SHA-256 in `NOTICE_ONLY` in the bundle script.

The Mac package also needs the metadata helper `src/bin/mac/vfr-addmeta`, signed with the same Developer ID and notarized. Run `npm run build:addmeta` once (and after any change to `native/addmeta.swift`). `npm run release:package` stops on a Mac if it is missing or not notarized.

## Pins

`sources.lock` has the URL, SHA-256, licence and targets of each archive, and a comment with the reason for each pin. To move one: change the URL and file name, download it, run `shasum -a 256 <file>`, put the hash in, `build.sh clean`, rebuild.

| Source | Pin | Note |
|---|---|---|
| FFmpeg | 9.1 | release tarball |
| x264 | stable branch commit `b35605ac` | GitLab generates the archive on request; if the hash changes for the same commit, compare the unpacked files before trusting a new one |
| x265 | 4.2 | release tarball from MulticoreWare's Bitbucket |
| nv-codec-headers | n12.2.72.0 | FFmpeg 9.1 needs 12.1.14.0 or newer. n13.1.15.0 is the newest but raises the NVIDIA driver minimum to the 570 series for features the panel doesn't use. Change the pin if 13.x is wanted |
| AMF headers | v1.5.3 | FFmpeg 9.1 needs 1.5.2 or newer |
| dav1d | 1.5.5 | newest 1.5.x release; software AV1 decoder, BSD-2-Clause |
| libvpl | v2.17.0 | FFmpeg needs 2.6 or newer; QSV loads Intel's runtime from the graphics driver |

## Known limits

- FFmpeg is configured with `--disable-autodetect`, so zlib is off. The MOV demuxer can't read the rare QuickTime file with a zlib-compressed `moov` header. Add `--enable-zlib` to the Mac configure line if one turns up (the macOS zlib is part of the OS). Windows would need zlib built as another pinned source.
- No absolute build path ships. FFmpeg's configure line (shown by `ffmpeg -version`) gives the prefix relative to `work/<target>/obj/ffmpeg` (`-I../../prefix/include`), and the libraries are compiled with `-ffile-prefix-map=<build root>=.`. Each target build stops if the binary, `version.txt`, `encoders.txt` or `configure-line.txt` holds the build root or a path under `/Volumes/` or `/Users/`.
- Each step logs to `work/<target>/logs/`, and an FFmpeg configure failure prints the end of `ffbuild/config.log`.
