#!/usr/bin/env bash
#
# Builds the FFmpeg that the VFR Fixer panel bundles, from pinned sources, so the
# binary and its complete corresponding source match exactly. See README.md.
#
# Usage: build.sh <step> [target]
#   mac-arm64   native Apple Silicon build
#   mac-x64     Intel build, cross-compiled on Apple Silicon (clang -arch x86_64)
#   win-x64     Windows build, cross-compiled with mingw-w64
#   all         the three builds above
#   download    fetch every source archive and verify its SHA-256
#   sources     pack the exact source archives and scripts/ffmpeg-build/ into
#               <build root>/out/ffmpeg-corresponding-source-<ffmpeg version>.tar
#   sign-mac [mac-arm64|mac-x64|all]
#               codesign, notarize and check the mac binaries in <build root>/out
#               (default all). A binary already signed with this identity, with the
#               hardened runtime flag and a notarization ticket, is checked but not
#               signed or submitted again.
#   clean       delete <build root>/work (keeps downloaded sources and out/)
#
# Environment:
#   JOBS=<n>               overrides the make job count (default: the core count).
#   FFMPEG_BUILD_ROOT=<dir> where sources/, work/ and out/ live. It must have no spaces,
#                          because x264, x265 and FFmpeg configure do not quote paths.
#                          Default: <repo>/build/ffmpeg, or $HOME/.cache/vfr-scanner-ffmpeg
#                          when the repo path contains a space.
#
# Homebrew supplies tools only (cmake, nasm, pkg-config, meson, ninja, mingw-w64). No Homebrew
# library is ever linked: pkg-config sees only this script's own prefix, CMake ignores
# /opt/homebrew, and each binary is audited for stray dependencies at the end.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
LOCK="$SCRIPT_DIR/sources.lock"

# The build root holds everything handed to third-party configure and make scripts, so
# its path must have no spaces (x264's Makefile, x265 and FFmpeg configure do not quote).
if [ -n "${FFMPEG_BUILD_ROOT:-}" ]; then
  BUILD_ROOT="$FFMPEG_BUILD_ROOT"
elif [[ "$REPO_ROOT" == *[[:space:]]* ]]; then
  BUILD_ROOT="${HOME:?HOME is not set}/.cache/vfr-scanner-ffmpeg"
else
  BUILD_ROOT="$REPO_ROOT/build/ffmpeg"
fi
mkdir -p "$BUILD_ROOT" || { printf 'ERROR: cannot create %s\n' "$BUILD_ROOT" >&2; exit 1; }
BUILD_ROOT="$(cd "$BUILD_ROOT" && pwd -P)"
if [[ "$BUILD_ROOT" == *[[:space:]]* ]]; then
  printf 'ERROR: the build root has a space in its path: %s\n  Set FFMPEG_BUILD_ROOT to a folder whose full path has no spaces.\n' "$BUILD_ROOT" >&2
  exit 1
fi
SOURCES_DIR="$BUILD_ROOT/sources"
WORK_ROOT="$BUILD_ROOT/work"
OUT_ROOT="$BUILD_ROOT/out"
JOBS="${JOBS:-$(sysctl -n hw.ncpu)}"

# sign-mac's Developer ID identity, "Developer ID Application: Your Name (TEAMID)", comes from VFR_SIGN_IDENTITY or, when that
# isn't set, from the first line of scripts/signing.local in the repo (untracked). signing_identity reads it when signing needs it.
SIGN_IDENTITY=""
TEAM_ID=""
NOTARY_PROFILE="AC_PASSWORD"
# An App Store Connect API key is used instead of the keychain profile when NOTARY_KEY (path to the .p8),
# NOTARY_KEY_ID and NOTARY_ISSUER are all set.
if [ -n "${NOTARY_KEY:-}" ] && [ -n "${NOTARY_KEY_ID:-}" ] && [ -n "${NOTARY_ISSUER:-}" ]; then
  NOTARY_AUTH=(--key "$NOTARY_KEY" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER")
else
  NOTARY_AUTH=(--keychain-profile "$NOTARY_PROFILE")
fi

ALL_TARGETS="mac-arm64 mac-x64 win-x64"

# meson and ninja may come from Homebrew or from a Python venv at <build root>/tools
# (python3 -m venv tools && tools/bin/pip install meson ninja). The venv wins if it exists.
if [ -d "$BUILD_ROOT/tools/bin" ]; then PATH="$BUILD_ROOT/tools/bin:$PATH"; export PATH; fi

log()  { printf '%s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

# Sets SIGN_IDENTITY and TEAM_ID (the ten characters in the identity's closing parentheses), or stops saying what is missing.
signing_identity() {
  local file="$REPO_ROOT/scripts/signing.local" id="${VFR_SIGN_IDENTITY:-}" team_re='\(([A-Z0-9]{10})\)$'
  if [ -z "$id" ] && [ -f "$file" ]; then
    id="$(awk '!/^[[:space:]]*(#|$)/ { sub(/^[[:space:]]+/, ""); sub(/[[:space:]]+$/, ""); print; exit }' "$file")"
  fi
  [ -n "$id" ] || die "No signing identity. Set VFR_SIGN_IDENTITY to \"Developer ID Application: Your Name (TEAMID)\", or put that line in scripts/signing.local."
  [[ "$id" =~ $team_re ]] || die "The signing identity \"$id\" doesn't end in a team ID in parentheses, as in \"Developer ID Application: Your Name (TEAMID)\"."
  SIGN_IDENTITY="$id"
  TEAM_ID="${BASH_REMATCH[1]}"
}

# ---------------------------------------------------------------------------
# sources.lock
# ---------------------------------------------------------------------------

lock_keys() { awk '!/^[[:space:]]*#/ && NF { print $1 }' "$LOCK"; }

# lock_get <key> <column number>
lock_get() {
  awk -v k="$1" -v c="$2" '!/^[[:space:]]*#/ && NF && $1 == k { print $c }' "$LOCK"
}

lock_archive() { printf '%s/%s' "$SOURCES_DIR" "$(lock_get "$1" 4)"; }

keys_for_target() {
  local k
  for k in $(lock_keys); do
    case ",$(lock_get "$k" 7)," in
      *",$1,"*) printf '%s\n' "$k" ;;
    esac
  done
}

sha256_of() { shasum -a 256 "$1" | awk '{ print $1 }'; }

# The build recipe: every file in scripts/ffmpeg-build that decides what the binary is. That is build.sh,
# sources.lock and any cross file or patch added later. README.md files and notices/ (licence texts that
# bundle-ffmpeg.mjs pins by SHA-256) are not part of it. Relative paths, sorted the same way everywhere.
# scripts/release-checks.mjs (recipeFiles) uses the same rule.
recipe_files() {
  ( cd "$SCRIPT_DIR" && find . -type f ! -name .DS_Store ! -name '*.md' ! -path './notices/*' | sed 's|^\./||' | LC_ALL=C sort )
}

# One "<sha256>  <path>" line per recipe file.
recipe_lines() {
  local f
  for f in $(recipe_files); do printf '%s  %s\n' "$(sha256_of "$SCRIPT_DIR/$f")" "$f"; done
}

recipe_digest() { recipe_lines | shasum -a 256 | awk '{ print $1 }'; }

# Download one source if it is missing or does not match, then check the hash.
fetch_source() {
  local key="$1" file url want got part
  file="$(lock_archive "$key")"
  url="$(lock_get "$key" 5)"
  want="$(lock_get "$key" 3)"
  [ -n "$want" ] || die "$key is not in sources.lock"
  mkdir -p "$SOURCES_DIR"
  if [ -f "$file" ] && [ "$(sha256_of "$file")" = "$want" ]; then
    log "  ok        $(basename "$file")"
    return 0
  fi
  part="$file.part"
  log "  download  $url"
  curl --fail --location --silent --show-error --retry 3 --output "$part" "$url" \
    || { rm -f "$part"; die "download failed: $url"; }
  got="$(sha256_of "$part")"
  if [ "$got" != "$want" ]; then
    mv "$part" "$file.mismatch"
    die "SHA-256 mismatch for $key
  expected $want
  got      $got
  The file is kept as $file.mismatch. Nothing was built. If the upstream file was
  replaced on purpose, check it, then update sources.lock."
  fi
  mv "$part" "$file"
  log "  verified  $(basename "$file")"
}

fetch_sources() {
  local k
  log "Sources (SHA-256 checked against sources.lock):"
  for k in "$@"; do fetch_source "$k"; done
}

FFMPEG_VERSION="$(lock_get ffmpeg 2)"

# Unpack a verified archive into a fresh directory, dropping the top folder.
extract() {
  local key="$1" dest="$2"
  rm -rf "$dest"
  mkdir -p "$dest"
  tar -xf "$(lock_archive "$key")" -C "$dest" --strip-components=1
}

write_sources_txt() {
  local k out="$OUT_ROOT/SOURCES.txt"
  mkdir -p "$OUT_ROOT"
  {
    echo "Corresponding source for the VFR Fixer FFmpeg $FFMPEG_VERSION builds"
    echo
    echo "Each archive below is the exact file the build used. build.sh checks every one against"
    echo "the SHA-256 given here (it is the same list as scripts/ffmpeg-build/sources.lock)."
    echo "scripts/ffmpeg-build/ holds the build recipe: build.sh, sources.lock and README.md."
    echo
    echo "The ffmpeg binaries are configured with --enable-gpl --enable-version3, so the"
    echo "binaries as a whole are under the GNU General Public License version 3 or later."
    echo "The text is in licenses/COPYING.GPLv3."
    echo
    for k in $(lock_keys); do
      echo "$k $(lock_get "$k" 2)"
      echo "  archive:  $(lock_get "$k" 4)"
      echo "  url:      $(lock_get "$k" 5)"
      echo "  sha256:   $(lock_get "$k" 3)"
      echo "  licence:  $(lock_get "$k" 6)"
      echo "  used in:  $(lock_get "$k" 7)"
      echo
    done
    echo "Toolchain: the Mac builds use Apple's clang and SDK. The Windows build uses"
    echo "mingw-w64 GCC, and statically links libgcc, libstdc++ (GCC Runtime Library Exception),"
    echo "and the mingw-w64 C runtime and winpthreads (permissive licences). The exact compiler"
    echo "versions are in out/<target>/toolchain.txt next to each binary."
  } > "$out"
  log "Wrote $out"
}

# ---------------------------------------------------------------------------
# Tools and environment
# ---------------------------------------------------------------------------

need() {
  command -v "$1" >/dev/null 2>&1 || die "$1 is missing. $2"
}

preflight() {
  local t
  [ "$(uname -s)" = "Darwin" ] || die "This script runs on a Mac."
  need curl "" ; need shasum "" ; need tar "" ; need awk ""
  need make "Install the Xcode command line tools: xcode-select --install"
  [ -x /usr/bin/clang ] || die "/usr/bin/clang is missing. Install the Xcode command line tools: xcode-select --install"
  need xcrun "Install the Xcode command line tools: xcode-select --install"
  need cmake "brew install cmake"
  need nasm "brew install nasm"
  need pkg-config "brew install pkgconf"
  need meson "brew install meson, or make a venv at <build root>/tools with meson and ninja in it"
  need ninja "brew install ninja, or make a venv at <build root>/tools with meson and ninja in it"
  for t in "$@"; do
    case "$t" in
      mac-arm64)
        [ "$(uname -m)" = "arm64" ] || die "mac-arm64 builds natively; this shell reports $(uname -m). Run it from an Apple Silicon shell (not under Rosetta)."
        ;;
      win-x64)
        local tool
        for tool in gcc g++ ar ranlib nm strip windres objdump; do
          need "x86_64-w64-mingw32-$tool" "brew install mingw-w64"
        done
        ;;
    esac
  done
}

# Per-target settings. Sets KIND, ARCH, MINVER, WORK, PREFIX, OUT, LOGDIR, EXE.
setup_target() {
  TARGET="$1"
  case "$TARGET" in
    mac-arm64) KIND=mac; ARCH=arm64;  MINVER=11.0;  EXE="" ;;
    mac-x64)   KIND=mac; ARCH=x86_64; MINVER=10.15; EXE="" ;;
    win-x64)   KIND=win; ARCH=x86_64; MINVER="";    EXE=".exe" ;;
    *) die "unknown target: $TARGET" ;;
  esac
  WORK="$WORK_ROOT/$TARGET"
  PREFIX="$WORK/prefix"
  OUT="$OUT_ROOT/$TARGET"
  LOGDIR="$WORK/logs"
  NASM="$(command -v nasm)"
  mkdir -p "$WORK/src" "$WORK/obj" "$WORK/stamps" "$PREFIX/lib/pkgconfig" "$PREFIX/include" "$OUT" "$LOGDIR"

  # Nothing from the user's environment may reach a compiler or linker.
  unset CPATH LIBRARY_PATH C_INCLUDE_PATH CPLUS_INCLUDE_PATH OBJC_INCLUDE_PATH \
        CFLAGS CXXFLAGS CPPFLAGS LDFLAGS PKG_CONFIG_PATH DYLD_LIBRARY_PATH \
        DYLD_FALLBACK_LIBRARY_PATH CMAKE_PREFIX_PATH CC CXX AR RANLIB || true
  # pkg-config sees this target's prefix and nothing else (not /opt/homebrew).
  export PKG_CONFIG_LIBDIR="$PREFIX/lib/pkgconfig"

  # Source file names (__FILE__ in asserts) and debug info name the build root as "." in every library, so no build
  # path can reach the binary. FFmpeg itself compiles through its relative src link and needs no map.
  MAP_FLAGS="-ffile-prefix-map=$BUILD_ROOT=."

  CM_COMMON=(-G "Unix Makefiles" -DCMAKE_BUILD_TYPE=Release
             "-DCMAKE_INSTALL_PREFIX=$PREFIX" -DCMAKE_INSTALL_LIBDIR=lib
             -DCMAKE_POLICY_VERSION_MINIMUM=3.5 "-DCMAKE_ASM_NASM_COMPILER=$NASM"
             "-DCMAKE_C_FLAGS=$MAP_FLAGS" "-DCMAKE_CXX_FLAGS=$MAP_FLAGS")

  if [ "$KIND" = "mac" ]; then
    SDK="$(xcrun --sdk macosx --show-sdk-path)"
    export SDKROOT="$SDK"
    MAC_CC="/usr/bin/clang -arch $ARCH"
    MAC_CXX="/usr/bin/clang++ -arch $ARCH"
    CM_COMMON+=(-DCMAKE_C_COMPILER=/usr/bin/clang -DCMAKE_CXX_COMPILER=/usr/bin/clang++
                "-DCMAKE_OSX_ARCHITECTURES=$ARCH" "-DCMAKE_OSX_DEPLOYMENT_TARGET=$MINVER"
                "-DCMAKE_OSX_SYSROOT=$SDK"
                "-DCMAKE_IGNORE_PREFIX_PATH=/opt/homebrew;/usr/local")
  else
    cat > "$WORK/toolchain-mingw.cmake" <<EOF
set(CMAKE_SYSTEM_NAME Windows)
set(CMAKE_SYSTEM_PROCESSOR x86_64)
set(CMAKE_C_COMPILER x86_64-w64-mingw32-gcc)
set(CMAKE_CXX_COMPILER x86_64-w64-mingw32-g++)
set(CMAKE_RC_COMPILER x86_64-w64-mingw32-windres)
set(CMAKE_AR x86_64-w64-mingw32-ar)
set(CMAKE_RANLIB x86_64-w64-mingw32-ranlib)
set(CMAKE_FIND_ROOT_PATH "$PREFIX")
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
EOF
    CM_COMMON+=("-DCMAKE_TOOLCHAIN_FILE=$WORK/toolchain-mingw.cmake")
  fi
}

# run <label> <command...>: log to $LOGDIR/<label>.log, show the tail on failure.
run() {
  local label="$1"; shift
  log "  $label"
  if ! "$@" >> "$LOGDIR/$label.log" 2>&1; then
    tail -n 40 "$LOGDIR/$label.log" >&2 || true
    if [ -n "${FAIL_TAIL:-}" ] && [ -f "$FAIL_TAIL" ]; then
      echo "--- tail of $FAIL_TAIL ---" >&2
      tail -n 60 "$FAIL_TAIL" >&2
    fi
    die "$label failed. Full log: $LOGDIR/$label.log"
  fi
}

# Stamps are keyed on the pinned hash, so a changed pin rebuilds. Edits to this script are
# caught by reset_stale_stamps, which drops the stamps when the recipe's hashes changed.
stamp_file() { printf '%s/stamps/%s-%s' "$WORK" "$1" "$(lock_get "$1" 3 | cut -c1-12)"; }
stamp_ok()   { [ -f "$(stamp_file "$1")" ]; }
stamp_set()  { : > "$(stamp_file "$1")"; }

# Edits to this script or to sources.lock must reach the binary. Stamps are keyed on the pinned hash only, so
# when the recipe differs from the one the stamps were made with (or nobody recorded which), they are dropped
# and every library is built again. Otherwise build-info.txt could vouch for a recipe the libraries never saw.
reset_stale_stamps() {
  local now file="$WORK/stamps/recipe.digest"
  now="$(recipe_digest)"
  if [ -f "$file" ] && [ "$(cat "$file")" = "$now" ]; then
    :
  elif [ -n "$(find "$WORK/stamps" -type f ! -name recipe.digest 2>/dev/null | head -n 1)" ]; then
    log "  the build recipe changed since the last build of $TARGET (or it was never recorded): building every library again"
    find "$WORK/stamps" -type f ! -name recipe.digest -delete
  fi
  printf '%s\n' "$now" > "$file"
}

# Replace (or add) the Libs.private line of a .pc file.
pc_set_private() {
  local f="$1" libs="$2"
  awk -v l="$libs" 'BEGIN { d = 0 }
    /^Libs\.private:/ { print "Libs.private: " l; d = 1; next }
    { print }
    END { if (!d) print "Libs.private: " l }' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
}

# Add a library to the Libs.private line unless it is already there.
pc_add_private() {
  local f="$1" lib="$2"
  grep -q -- "$lib" "$f" && return 0
  awk -v l="$lib" 'BEGIN { d = 0 }
    /^Libs\.private:/ { print $0 " " l; d = 1; next }
    { print }
    END { if (!d) print "Libs.private: " l }' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
}

# ---------------------------------------------------------------------------
# Libraries
# ---------------------------------------------------------------------------

build_x264() {
  stamp_ok x264 && { log "  x264 already built"; return 0; }
  local src="$WORK/src/x264"
  extract x264 "$src"
  pushd "$src" >/dev/null
  local args=(--prefix="$PREFIX" --enable-static --enable-pic --disable-cli
              --bit-depth=all --chroma-format=all
              --disable-opencl --disable-avs --disable-swscale --disable-lavf
              --disable-ffms --disable-gpac --disable-lsmash)
  if [ "$KIND" = "mac" ]; then
    args+=("--extra-cflags=-mmacosx-version-min=$MINVER $MAP_FLAGS" "--extra-ldflags=-mmacosx-version-min=$MINVER")
    [ "$ARCH" = "x86_64" ] && args+=(--host=x86_64-apple-darwin)
    run x264-configure env "CC=$MAC_CC" ./configure "${args[@]}"
  else
    args+=(--host=x86_64-w64-mingw32 --cross-prefix=x86_64-w64-mingw32- "--extra-cflags=$MAP_FLAGS")
    run x264-configure ./configure "${args[@]}"
  fi
  run x264-make make -j"$JOBS"
  run x264-install make install-lib-static
  popd >/dev/null
  [ -f "$PREFIX/lib/pkgconfig/x264.pc" ] || die "x264.pc was not installed"
  stamp_set x264
}

# x265 as one library with 8, 10 and 12 bit: build the 12 and 10 bit libraries, then the
# 8 bit one that links them, then merge the three archives (x265's own multilib recipe).
build_x265() {
  stamp_ok x265 && { log "  x265 already built"; return 0; }
  local src="$WORK/src/x265" obj="$WORK/obj/x265" source_dir
  extract x265 "$src"
  source_dir="$src/source"
  rm -rf "$obj"; mkdir -p "$obj/12bit" "$obj/10bit" "$obj/8bit"

  local sve=()
  [ "$TARGET" = "mac-arm64" ] && sve=(-DENABLE_SVE=OFF -DENABLE_SVE2=OFF -DENABLE_SVE2_BITPERM=OFF)
  local common=("${CM_COMMON[@]}" -DENABLE_SHARED=OFF -DENABLE_CLI=OFF -DLIB_INSTALL_DIR=lib)
  [ "${#sve[@]}" -gt 0 ] && common+=("${sve[@]}")

  pushd "$obj/12bit" >/dev/null
  run x265-12bit-configure cmake "$source_dir" "${common[@]}" -DHIGH_BIT_DEPTH=ON -DEXPORT_C_API=OFF -DMAIN12=ON
  run x265-12bit-make make -j"$JOBS"
  popd >/dev/null

  pushd "$obj/10bit" >/dev/null
  run x265-10bit-configure cmake "$source_dir" "${common[@]}" -DHIGH_BIT_DEPTH=ON -DEXPORT_C_API=OFF
  run x265-10bit-make make -j"$JOBS"
  popd >/dev/null

  pushd "$obj/8bit" >/dev/null
  ln -sf ../10bit/libx265.a libx265_main10.a
  ln -sf ../12bit/libx265.a libx265_main12.a
  run x265-8bit-configure cmake "$source_dir" "${common[@]}" \
    "-DEXTRA_LIB=x265_main10.a;x265_main12.a" -DEXTRA_LINK_FLAGS=-L. -DLINKED_10BIT=ON -DLINKED_12BIT=ON
  run x265-8bit-make make -j"$JOBS"
  run x265-install make install   # headers and x265.pc; the archive is replaced below
  mv libx265.a libx265_main.a
  if [ "$KIND" = "mac" ]; then
    run x265-merge /usr/bin/libtool -static -o libx265.a libx265_main.a libx265_main10.a libx265_main12.a
  else
    printf 'CREATE libx265.a\nADDLIB libx265_main.a\nADDLIB libx265_main10.a\nADDLIB libx265_main12.a\nSAVE\nEND\n' \
      > merge.mri
    run x265-merge sh -c 'x86_64-w64-mingw32-ar -M < merge.mri'
    run x265-ranlib x86_64-w64-mingw32-ranlib libx265.a
  fi
  popd >/dev/null
  cp "$obj/8bit/libx265.a" "$PREFIX/lib/libx265.a"

  # x265's generated .pc lists the compiler's implicit libraries (including -lgcc_s on
  # some toolchains). Replace the private line with what a static link needs.
  [ -f "$PREFIX/lib/pkgconfig/x265.pc" ] || die "x265.pc was not installed"
  if [ "$KIND" = "mac" ]; then
    pc_set_private "$PREFIX/lib/pkgconfig/x265.pc" "-lc++ -lm"
  else
    pc_set_private "$PREFIX/lib/pkgconfig/x265.pc" "-lstdc++ -lm"
  fi
  # The merged archive must hold all three bit depths.
  local syms
  local nm_tool=nm
  [ "$KIND" = "win" ] && nm_tool=x86_64-w64-mingw32-nm
  syms="$("$nm_tool" -g "$PREFIX/lib/libx265.a" 2>/dev/null | grep -c 'x265_12bit\|x265_10bit' || true)"
  [ "${syms:-0}" -gt 0 ] || die "libx265.a has no 10 or 12 bit symbols: the multilib merge failed"
  stamp_set x265
}

build_nv_codec_headers() {
  stamp_ok nv-codec-headers && { log "  nv-codec-headers already installed"; return 0; }
  local src="$WORK/src/nv-codec-headers"
  extract nv-codec-headers "$src"
  pushd "$src" >/dev/null
  run nv-codec-headers-install make install "PREFIX=$PREFIX" LIBDIR=lib
  popd >/dev/null
  [ -f "$PREFIX/lib/pkgconfig/ffnvcodec.pc" ] || die "ffnvcodec.pc was not installed"
  stamp_set nv-codec-headers
}

build_amf_headers() {
  stamp_ok amf-headers && { log "  AMF headers already installed"; return 0; }
  local src="$WORK/src/amf-headers"
  extract amf-headers "$src"
  [ -d "$src/AMF/core" ] || die "AMF/core is not in the AMF headers archive"
  rm -rf "$PREFIX/include/AMF"
  cp -R "$src/AMF" "$PREFIX/include/AMF"
  stamp_set amf-headers
}

build_libvpl() {
  stamp_ok libvpl && { log "  libvpl already built"; return 0; }
  local src="$WORK/src/libvpl" obj="$WORK/obj/libvpl"
  extract libvpl "$src"
  rm -rf "$obj"; mkdir -p "$obj"
  pushd "$obj" >/dev/null
  run libvpl-configure cmake "$src" "${CM_COMMON[@]}" -DBUILD_SHARED_LIBS=OFF -DBUILD_TESTS=OFF \
    -DBUILD_EXAMPLES=OFF -DINSTALL_EXAMPLES=OFF -DCMAKE_INSTALL_BINDIR=bin -DCMAKE_INSTALL_INCLUDEDIR=include
  run libvpl-make make -j"$JOBS"
  run libvpl-install make install
  popd >/dev/null
  [ -f "$PREFIX/lib/pkgconfig/vpl.pc" ] || die "vpl.pc was not installed"
  # The dispatcher is C++; FFmpeg links it statically and needs the C++ runtime.
  pc_add_private "$PREFIX/lib/pkgconfig/vpl.pc" "-lstdc++"
  stamp_set libvpl
}

# dav1d: the software AV1 decoder (FFmpeg's own av1 decoder needs a hardware decoder).
# A static library built with meson and ninja; no tools, tests or docs.
build_dav1d() {
  stamp_ok dav1d && { log "  dav1d already built"; return 0; }
  local src="$WORK/src/dav1d" obj="$WORK/obj/dav1d" mfile="$WORK/meson-$TARGET.ini" mode family
  extract dav1d "$src"
  rm -rf "$obj"; mkdir -p "$obj"
  if [ "$KIND" = "mac" ]; then
    family=x86_64
    [ "$ARCH" = "arm64" ] && family=aarch64
    cat > "$mfile" <<EOF
[binaries]
c = '/usr/bin/clang'
cpp = '/usr/bin/clang++'
ar = '/usr/bin/ar'
ranlib = '/usr/bin/ranlib'
strip = '/usr/bin/strip'

[built-in options]
c_args = ['-arch', '$ARCH', '-mmacosx-version-min=$MINVER', '$MAP_FLAGS']
c_link_args = ['-arch', '$ARCH', '-mmacosx-version-min=$MINVER']
cpp_args = ['-arch', '$ARCH', '-mmacosx-version-min=$MINVER', '$MAP_FLAGS']
cpp_link_args = ['-arch', '$ARCH', '-mmacosx-version-min=$MINVER']

[host_machine]
system = 'darwin'
subsystem = 'macos'
kernel = 'xnu'
cpu_family = '$family'
cpu = '$ARCH'
endian = 'little'

[properties]
needs_exe_wrapper = false
EOF
  else
    cat > "$mfile" <<EOF
[binaries]
c = 'x86_64-w64-mingw32-gcc'
cpp = 'x86_64-w64-mingw32-g++'
ar = 'x86_64-w64-mingw32-ar'
ranlib = 'x86_64-w64-mingw32-ranlib'
strip = 'x86_64-w64-mingw32-strip'
windres = 'x86_64-w64-mingw32-windres'

[built-in options]
c_args = ['$MAP_FLAGS']
cpp_args = ['$MAP_FLAGS']

[host_machine]
system = 'windows'
cpu_family = 'x86_64'
cpu = 'x86_64'
endian = 'little'

[properties]
needs_exe_wrapper = true
EOF
  fi
  # arm64 is the machine that runs the build, so it is a native build; the others are cross builds.
  if [ "$TARGET" = "mac-arm64" ]; then mode="--native-file"; else mode="--cross-file"; fi
  run dav1d-configure meson setup "$obj" "$src" "$mode" "$mfile" "--prefix=$PREFIX" --libdir=lib \
    --buildtype=release -Ddefault_library=static -Denable_tools=false -Denable_tests=false \
    -Denable_docs=false
  run dav1d-build ninja -C "$obj"
  run dav1d-install ninja -C "$obj" install
  [ -f "$PREFIX/lib/pkgconfig/dav1d.pc" ] || die "dav1d.pc was not installed"
  [ -f "$PREFIX/lib/libdav1d.a" ] || die "libdav1d.a was not installed"
  stamp_set dav1d
}

# ---------------------------------------------------------------------------
# FFmpeg
# ---------------------------------------------------------------------------

build_ffmpeg() {
  local src="$WORK/src/ffmpeg" obj="$WORK/obj/ffmpeg"
  extract ffmpeg "$src"
  rm -rf "$obj"; mkdir -p "$obj"

  local args=(--enable-gpl --enable-version3 --enable-static --disable-shared
              --disable-autodetect --disable-doc --disable-ffplay --disable-ffprobe
              --disable-network --enable-libx264 --enable-libx265 --enable-libdav1d
              --pkg-config=pkg-config --pkg-config-flags=--static)
  # FFmpeg records its configure line in the binary (ffmpeg -version), so the prefix is given relative to the folder
  # configure and make run in ($obj), and no absolute build path is in it. pkg-config's flags are not recorded.
  local rel=../../prefix
  [ "$(cd "$obj/$rel" && pwd -P)" = "$(cd "$PREFIX" && pwd -P)" ] || die "$rel from $obj is not $PREFIX"
  if [ "$KIND" = "mac" ]; then
    args+=(--enable-videotoolbox --enable-audiotoolbox
           "--cc=$MAC_CC" "--cxx=$MAC_CXX" "--arch=$ARCH" --target-os=darwin
           "--extra-cflags=-I$rel/include -mmacosx-version-min=$MINVER"
           "--extra-ldflags=-L$rel/lib -mmacosx-version-min=$MINVER")
    [ "$ARCH" = "x86_64" ] && args+=(--enable-cross-compile)
  else
    args+=(--enable-ffnvcodec --enable-nvenc --enable-amf --enable-libvpl
           --enable-d3d11va --enable-mediafoundation
           --enable-cross-compile --arch=x86_64 --target-os=mingw32
           --cross-prefix=x86_64-w64-mingw32-
           "--extra-cflags=-I$rel/include"
           "--extra-ldflags=-L$rel/lib -static -static-libgcc -static-libstdc++")
  fi
  printf '%s\n' "${args[@]}" > "$OUT/configure-line.txt"

  pushd "$obj" >/dev/null
  FAIL_TAIL="$obj/ffbuild/config.log" run ffmpeg-configure "$src/configure" "${args[@]}"
  run ffmpeg-make make -j"$JOBS"
  popd >/dev/null
}

# The panel's needs, checked against what configure turned on (works for the cross build too).
verify_components() {
  local obj="$WORK/obj/ffmpeg" header missing="" c want
  header="$obj/config_components.h"
  [ -f "$header" ] || die "config_components.h not found: configure did not finish"
  want="LIBX264_ENCODER LIBX265_ENCODER PRORES_KS_ENCODER
        H264_DECODER HEVC_DECODER LIBDAV1D_DECODER PRORES_DECODER AAC_DECODER PCM_S16LE_DECODER PCM_S24LE_DECODER
        MOV_MUXER MP4_MUXER MOV_DEMUXER
        FPS_FILTER SCALE_FILTER FORMAT_FILTER SETPARAMS_FILTER"
  if [ "$KIND" = "mac" ]; then
    want="$want HEVC_VIDEOTOOLBOX_ENCODER PRORES_VIDEOTOOLBOX_ENCODER"
  else
    want="$want HEVC_NVENC_ENCODER HEVC_AMF_ENCODER HEVC_QSV_ENCODER"
  fi
  for c in $want; do
    grep -q "^#define CONFIG_$c 1" "$obj/config_components.h" || missing="$missing $c"
  done
  [ -z "$missing" ] || die "configure left these out:$missing"
  log "  components: every encoder, decoder, muxer, demuxer and filter the panel uses is in"
}

# No Homebrew or other non-system library may be linked in or referenced.
audit_dependencies() {
  local bin="$OUT/ffmpeg$EXE" bad
  if [ "$KIND" = "mac" ]; then
    log "  Linked libraries:"
    otool -L "$bin" | tail -n +2 | awk '{ print "    " $1 }'
    bad="$(otool -L "$bin" | tail -n +2 | awk '{ print $1 }' | grep -v '^/usr/lib/\|^/System/Library/' || true)"
    [ -z "$bad" ] || die "ffmpeg links libraries outside the OS:
$bad"
    # No -q: grep -q exits at the first match and strings dies of SIGPIPE, which pipefail reports as a failure.
    if strings -a "$bin" | grep '/opt/homebrew\|/usr/local/Cellar\|/usr/local/opt' >/dev/null; then
      die "the binary mentions a Homebrew path; something was linked from Homebrew"
    fi
  else
    log "  Imported DLLs:"
    x86_64-w64-mingw32-objdump -p "$bin" | awk '/DLL Name/ { print "    " $3 }'
    bad="$(x86_64-w64-mingw32-objdump -p "$bin" | awk '/DLL Name/ { print $3 }' \
           | grep -i '^lib.*\.dll$\|mingw\|gcc\|stdc\|pthread' || true)"
    [ -z "$bad" ] || die "ffmpeg.exe needs DLLs that are not part of Windows:
$bad"
    if strings -a "$bin" | grep '/opt/homebrew' >/dev/null; then
      warn "ffmpeg.exe mentions a Homebrew path (likely mingw-w64 runtime text); check that no Homebrew library was linked"
    fi
  fi
  log "  dependencies: OS libraries only"
}

# Run real encodes with the binary: every encoder family the panel uses, then decode each result.
smoke_test() {
  local bin="$1" runner="$2" dir="$WORK/smoke" n=0 vt_missing=""
  rm -rf "$dir"; mkdir -p "$dir"
  ff() { $runner "$bin" -hide_banner -loglevel error -nostdin -y "$@"; }

  ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" -f lavfi -i "sine=frequency=440:duration=2" \
     -c:v prores_ks -profile:v 3 -pix_fmt yuv422p10le -c:a pcm_s16le "$dir/src.mov" \
     || die "smoke test: could not make the ProRes test source (prores_ks, lavfi, pcm)"

  # The software AV1 decoder (there is no AV1 encoder in this build to make a clip with).
  $runner "$bin" -hide_banner -decoders 2>/dev/null | grep libdav1d >/dev/null \
    || die "smoke test: libdav1d is not in the decoder list"
  log "    ok  libdav1d decoder is listed"

  # enc <name> <required|optional> <pix_fmt> <encoder options...>
  enc() {
    local name="$1" need="$2" pix="$3" out="$dir/$1.mov"; shift 3
    if $runner "$bin" -hide_banner -loglevel error -nostdin -y -i "$dir/src.mov" \
         -map 0:v:0 -map 0:a? -map_metadata 0 -vf "fps=24,scale=640:-2,format=$pix" "$@" \
         -c:a copy -movflags +faststart -progress pipe:1 -nostats "$out" \
         > "$dir/$name.progress" 2> "$dir/$name.err" \
       && grep -q '^progress=end' "$dir/$name.progress" \
       && ff -i "$out" -f null - 2> "$dir/$name.decode"; then
      n=$((n + 1))
      log "    ok  $name"
    elif [ "$need" = "optional" ]; then
      vt_missing="$vt_missing $name"
      warn "$name did not run here (hardware encoders can depend on the session): $(head -n 1 "$dir/$name.err")"
    else
      cat "$dir/$name.err" >&2
      die "smoke test failed: $name"
    fi
  }

  log "  Smoke test with $bin:"
  enc x264-420-8bit      required yuv420p    -c:v libx264 -crf 20
  enc x264-422-10bit     required yuv422p10le -c:v libx264 -crf 20 -profile:v high422
  enc x265-420-8bit      required yuv420p    -c:v libx265 -crf 24 -tag:v hvc1 -x265-params log-level=error
  enc x265-420-10bit     required yuv420p10le -c:v libx265 -crf 24 -tag:v hvc1 -x265-params log-level=error
  enc x265-422-10bit     required yuv422p10le -c:v libx265 -crf 24 -tag:v hvc1 -x265-params log-level=error
  enc x265-420-12bit     required yuv420p12le -c:v libx265 -crf 24 -x265-params log-level=error
  enc prores-ks          required yuv422p10le -c:v prores_ks -profile:v 2 -vendor apl0
  # The conform labels each frame's color with setparams ahead of the encoder.
  ff -i "$dir/src.mov" -map 0:v:0 -vf "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709" \
     -c:v libx265 -crf 24 -tag:v hvc1 -x265-params log-level=error -pix_fmt yuv422p10le "$dir/setparams.mov" \
     && ff -i "$dir/setparams.mov" -f null - \
     || die "smoke test failed: setparams filter"
  n=$((n + 1)); log "    ok  setparams"
  if [ "$KIND" = "mac" ]; then
    enc hevc-videotoolbox  optional p010le    -c:v hevc_videotoolbox -allow_sw 0 -q:v 60 -profile:v main10 -tag:v hvc1
    enc prores-videotoolbox optional yuv422p10le -c:v prores_videotoolbox -profile:v standard
  fi
  # AAC in and out of MP4 (audio is stream copy in the panel; this proves the AAC decoder and mp4 mux).
  ff -f lavfi -i "testsrc2=size=320x180:rate=24:duration=1" -f lavfi -i "sine=duration=1" \
     -c:v libx265 -x265-params log-level=error -pix_fmt yuv420p -c:a aac -movflags +faststart "$dir/aac.mp4" \
     && ff -i "$dir/aac.mp4" -map 0:v:0 -map 0:a? -c:v libx265 -x265-params log-level=error -c:a copy -movflags +faststart "$dir/aac-copy.mp4" \
     && ff -i "$dir/aac-copy.mp4" -f null - \
     || die "smoke test failed: AAC in MP4"
  n=$((n + 1)); log "    ok  aac-in-mp4"
  log "  smoke test: $n cases passed${vt_missing:+; not run here:$vt_missing}"
}

# No absolute build path may ship: not the build root, and nothing under /Volumes/ or /Users/, in the binary or the
# text files that go beside it. scripts/release-checks.mjs (bundledPathProblems) checks the packed bin/ folder the same way.
audit_paths() {
  local f hits
  for f in "$OUT/ffmpeg$EXE" "$OUT/version.txt" "$OUT/encoders.txt" "$OUT/configure-line.txt"; do
    hits="$(LC_ALL=C grep -a -o -F -e "$BUILD_ROOT" -e /Volumes/ -e /Users/ "$f" | sort -u || true)"
    [ -z "$hits" ] || die "$f holds a build path ($(printf '%s' "$hits" | tr '\n' ' ')); it must not ship"
  done
  log "  paths: no build path in the binary, version.txt, encoders.txt or configure-line.txt"
}

write_version_txt() {
  local bin="$OUT/ffmpeg$EXE" obj="$WORK/obj/ffmpeg" cfg year cc_line
  if [ "$KIND" = "mac" ] && { [ "$ARCH" = "arm64" ] || arch -x86_64 /usr/bin/true 2>/dev/null; }; then
    if [ "$ARCH" = "arm64" ]; then "$bin" -version > "$OUT/version.txt"
    else arch -x86_64 "$bin" -version > "$OUT/version.txt"; fi
  else
    # The binary can't run here, so the version text is made from what the build recorded. The compiler named is the
    # one that built this target: Apple's clang for a Mac build (mac-x64 on Apple Silicon without Rosetta ends up
    # here), mingw for the Windows build.
    cfg="$(sed -n 's/^#define FFMPEG_CONFIGURATION "\(.*\)"$/\1/p' "$obj/config.h" | sed 's/\\"/"/g')"
    year="$(sed -n 's/^#define CONFIG_THIS_YEAR \([0-9]*\)$/\1/p' "$obj/config.h")"
    if [ "$KIND" = "mac" ]; then cc_line="$(/usr/bin/clang -arch "$ARCH" --version | head -n 1)"
    else cc_line="$(x86_64-w64-mingw32-gcc --version | head -n 1)"; fi
    {
      echo "ffmpeg version $FFMPEG_VERSION Copyright (c) 2000-${year:-$(date +%Y)} the FFmpeg developers"
      echo "built with $cc_line (cross-compiled; not run on this machine)"
      echo "configuration: $cfg"
    } > "$OUT/version.txt"
  fi
}

# encoders.txt: the encoder list of the binary, so scripts/release-checks.mjs can check it has libx264, libx265 and
# prores_ks (software mode) or has no libx264 or libx265 (hardware mode). It is the output of `ffmpeg -encoders` when the
# binary runs here; for the cross-compiled Windows build (and mac-x64 without Rosetta) it is every encoder configure
# turned on, one name per line, read from config_components.h.
write_encoders_txt() {
  local bin="$OUT/ffmpeg$EXE" obj="$WORK/obj/ffmpeg"
  if [ "$KIND" = "mac" ] && [ "$ARCH" = "arm64" ]; then
    "$bin" -hide_banner -encoders > "$OUT/encoders.txt"
  elif [ "$KIND" = "mac" ] && arch -x86_64 /usr/bin/true 2>/dev/null; then
    arch -x86_64 "$bin" -hide_banner -encoders > "$OUT/encoders.txt"
  else
    {
      echo "# Encoders configure turned on, read from config_components.h (cross-compiled; not run on this machine)."
      sed -n 's/^#define CONFIG_\([A-Z0-9_]*\)_ENCODER 1$/\1/p' "$obj/config_components.h" | tr 'A-Z' 'a-z'
    } > "$OUT/encoders.txt"
  fi
}

# build-info.txt: which recipe built this binary. scripts/release-checks.mjs requires these hashes to equal
# the repo's recipe and the one inside the corresponding-source tar, so a binary from an older recipe or an
# older sources.lock can't be packaged. bundle-ffmpeg.mjs copies it into the bundle.
# It also records the SHA-256 of the binary itself ("binary: <sha256>"), so a binary that was copied in by a build
# that then failed can't be paired with an older build-info.txt. It is written last, after the smoke test passed, and the
# old one is removed when a target build starts. `sign-mac` changes the binary (the signature), so it records the
# signed binary's hash here too (set_binary_hash).
write_build_info() {
  {
    echo "# Written by scripts/ffmpeg-build/build.sh $TARGET. One line per recipe file: SHA-256, two spaces, path."
    echo "target: $TARGET"
    echo "binary: $(sha256_of "$OUT/ffmpeg$EXE")"
    recipe_lines
  } > "$OUT/build-info.txt.part"
  mv -f "$OUT/build-info.txt.part" "$OUT/build-info.txt"
}

# Records the hash of the binary as it is now in build-info.txt (used after signing, which changes the file).
set_binary_hash() {
  local dir="$1" bin="$2" info="$1/build-info.txt" hash
  [ -f "$info" ] || die "$info is missing, so the binary can't be tied to a build; run build.sh again for this target."
  hash="$(sha256_of "$bin")"
  { grep -v '^binary:' "$info" | awk -v h="$hash" '{ print } /^target:/ { print "binary: " h }'; } > "$info.part"
  mv -f "$info.part" "$info"
}

write_toolchain_txt() {
  {
    echo "target: $TARGET"
    echo "built:  $(date '+%Y-%m-%d %H:%M:%S %z')"
    echo "host:   $(uname -srm)"
    echo "cmake:  $(cmake --version | head -n 1)"
    echo "nasm:   $(nasm -v | head -n 1)"
    echo "make:   $(make --version | head -n 1)"
    if [ "$KIND" = "mac" ]; then
      echo "clang:  $(/usr/bin/clang --version | head -n 1)"
      echo "sdk:    $SDK"
      echo "min macOS: $MINVER"
    else
      echo "gcc:    $(x86_64-w64-mingw32-gcc --version | head -n 1)"
      echo "gcc -v: $(x86_64-w64-mingw32-gcc -v 2>&1 | grep -i 'thread model' || true)"
      if command -v brew >/dev/null 2>&1; then
        echo "brew mingw-w64: $(brew list --versions mingw-w64 2>/dev/null || echo unknown)"
      fi
      # The version of the mingw-w64 runtime that is linked in, read from the installed headers (not from a pin), so the
      # licence notice bundle-ffmpeg writes names the toolchain that actually built the binary. winpthreads ships with it.
      # The match is on the macro name exactly: __MINGW64_VERSION_STR also mentions MAJOR, MINOR and BUGFIX.
      local mingw_ver
      mingw_ver="$(printf '#include <_mingw.h>\n' | x86_64-w64-mingw32-gcc -dM -E -x c - 2>/dev/null \
        | awk '$2 == "__MINGW64_VERSION_MAJOR" {a=$3} $2 == "__MINGW64_VERSION_MINOR" {b=$3} $2 == "__MINGW64_VERSION_BUGFIX" {c=$3} END { if (a != "" && b != "") print a "." b "." (c == "" ? 0 : c) }')"
      echo "mingw-w64: ${mingw_ver:-unknown}"
      echo "winpthreads: ${mingw_ver:-unknown}"
    fi
  } > "$OUT/toolchain.txt"
}

build_target() {
  local t="$1" k
  setup_target "$t"
  log
  log "=== $t ==="
  reset_stale_stamps
  # A failed build must not leave a new binary beside the previous build's build-info.txt: it is written again, last.
  rm -f "$OUT/build-info.txt" "$OUT/build-info.txt.part" "$OUT/encoders.txt"
  fetch_sources $(keys_for_target "$t")
  build_x264
  build_x265
  build_dav1d
  if [ "$KIND" = "win" ]; then
    build_nv_codec_headers
    build_amf_headers
    build_libvpl
  fi
  log "  pkg-config: $(pkg-config --static --libs x264 x265 dav1d | tr '\n' ' ')"
  build_ffmpeg
  verify_components

  cp "$WORK/obj/ffmpeg/ffmpeg$EXE" "$OUT/ffmpeg$EXE"
  if [ "$KIND" = "mac" ]; then
    # Ad-hoc signature so the file runs here. `sign-mac` replaces it with the Developer ID one.
    codesign --force --sign - "$OUT/ffmpeg" >/dev/null 2>&1
  fi
  audit_dependencies
  if [ "$TARGET" = "mac-arm64" ]; then
    smoke_test "$OUT/ffmpeg" ""
  elif [ "$TARGET" = "mac-x64" ]; then
    if arch -x86_64 /usr/bin/true 2>/dev/null; then smoke_test "$OUT/ffmpeg" "arch -x86_64"
    else warn "Rosetta is not installed: the mac-x64 binary was built but not run"; fi
  else
    log "  win-x64: built but not run on this machine; try it on a Windows PC"
  fi
  write_version_txt
  write_encoders_txt
  write_toolchain_txt
  audit_paths
  write_build_info
  log "  -> $OUT/ffmpeg$EXE"
  log "  -> $OUT/version.txt"
  log "  -> $OUT/encoders.txt"
  log "  -> $OUT/build-info.txt"
}

# ---------------------------------------------------------------------------
# sources: the corresponding-source tarball
# ---------------------------------------------------------------------------

step_sources() {
  local k name stage tarball
  fetch_sources $(lock_keys)
  write_sources_txt
  name="ffmpeg-corresponding-source-$FFMPEG_VERSION"
  stage="$OUT_ROOT/.stage/$name"
  tarball="$OUT_ROOT/$name.tar"
  rm -rf "$OUT_ROOT/.stage"
  # The layout mirrors the repo, so `scripts/ffmpeg-build/build.sh` runs from the unpacked
  # folder and finds the archives where it expects them.
  mkdir -p "$stage/build/ffmpeg/sources" "$stage/scripts" "$stage/licenses"
  for k in $(lock_keys); do cp "$(lock_archive "$k")" "$stage/build/ffmpeg/sources/"; done
  cp -R "$SCRIPT_DIR" "$stage/scripts/ffmpeg-build"
  find "$stage" -name .DS_Store -delete
  cp "$OUT_ROOT/SOURCES.txt" "$stage/SOURCES.txt"
  cp "$REPO_ROOT/licenses/COPYING.GPLv3" "$stage/licenses/COPYING.GPLv3"
  rm -f "$tarball"
  COPYFILE_DISABLE=1 tar -cf "$tarball" -C "$OUT_ROOT/.stage" "$name"
  rm -rf "$OUT_ROOT/.stage"
  log "Wrote $tarball"
  log "  sha256 $(sha256_of "$tarball")"
  log "  $(du -h "$tarball" | awk '{ print $1 }')"
}

# ---------------------------------------------------------------------------
# sign-mac: Developer ID signature, notarization, checks
# ---------------------------------------------------------------------------

step_sign_mac() {
  local want="${1:-all}" targets t bin zip submit id status info did=0 done_already
  case "$want" in
    all) targets="mac-arm64 mac-x64" ;;
    mac-arm64|mac-x64) targets="$want" ;;
    *) die "sign-mac takes mac-arm64, mac-x64 or all, not: $want" ;;
  esac
  [ "$(uname -s)" = "Darwin" ] || die "sign-mac runs on a Mac."
  need xcrun "Install the Xcode command line tools: xcode-select --install"
  need ditto ""; need codesign ""
  signing_identity
  security find-identity -v -p codesigning | grep -F "\"$SIGN_IDENTITY\"" >/dev/null \
    || die "The signing identity is not in the keychain: $SIGN_IDENTITY"

  for t in $targets; do
    bin="$OUT_ROOT/$t/ffmpeg"
    if [ ! -f "$bin" ]; then warn "$t: $bin not found, skipped (run build.sh $t first)"; continue; fi
    log
    log "=== sign $t ==="

    # Already signed with this identity, hardened runtime on, and notarized? Then skip signing and submitting.
    # The output is captured once and searched as a variable (see the SIGPIPE note in the checks below).
    done_already=0
    info="$(codesign -dvv "$bin" 2>&1 || true)"
    if grep -F -- "Authority=$SIGN_IDENTITY" <<<"$info" >/dev/null \
       && grep 'flags=.*runtime' <<<"$info" >/dev/null \
       && codesign --verify --strict --test-requirement="=notarized" "$bin" >/dev/null 2>&1; then
      done_already=1
      log "  already signed with $SIGN_IDENTITY, hardened runtime on, notarization accepted: not signing or submitting again"
    fi

    if [ "$done_already" = "0" ]; then
      codesign --force --sign "$SIGN_IDENTITY" --options runtime --timestamp "$bin"
      codesign --verify --strict --verbose=2 "$bin"

      zip="$OUT_ROOT/$t/ffmpeg-$t-notarize.zip"
      rm -f "$zip"
      ditto -c -k --keepParent "$bin" "$zip"
      log "  submitting to Apple (this waits for the result)"
      submit="$OUT_ROOT/$t/notarization.txt"
      xcrun notarytool submit "$zip" "${NOTARY_AUTH[@]}" --wait 2>&1 | tee "$submit" || true
      id="$(awk '/^ *id:/ { print $2; exit }' "$submit")"
      status="$(awk '/^ *status:/ { s = $2 } END { print s }' "$submit")"
      if [ "$status" != "Accepted" ]; then
        [ -n "$id" ] && xcrun notarytool log "$id" "${NOTARY_AUTH[@]}" || true
        die "$t: notarization status is '${status:-unknown}', not Accepted"
      fi
      rm -f "$zip"
    fi

    log "  checks:"
    # Capture once. "codesign | grep -q" fails under pipefail: grep -q exits at the first match,
    # codesign gets SIGPIPE, and the pipeline returns non-zero even though the flag is there.
    info="$(codesign -dvv "$bin" 2>&1)"
    grep -E 'Identifier|Authority=Developer ID Application|TeamIdentifier|Timestamp|flags=' <<<"$info" | sed 's/^/    /'
    grep 'flags=.*runtime' <<<"$info" >/dev/null || die "$t: the hardened runtime flag is missing"
    grep -F "TeamIdentifier=$TEAM_ID" <<<"$info" >/dev/null || die "$t: wrong team identifier (expected $TEAM_ID)"
    # A bare binary has no stapled ticket, so codesign -R notarized cannot pass. spctl asks Apple's
    # records instead. Capture the output once and search the variable (no grep -q in a pipeline).
    local sp
    sp="$(spctl -a -vvv -t install "$bin" 2>&1 || true)"
    printf '%s\n' "$sp" | sed 's/^/    spctl: /'
    case "$sp" in
      *"source=Notarized Developer ID"*) ;;
      *) die "$t: spctl did not report 'source=Notarized Developer ID'" ;;
    esac
    log "    archs: $(lipo -archs "$bin")"
    if [ "$t" = "mac-arm64" ]; then "$bin" -version | head -n 1 | sed 's/^/    runs: /'
    elif arch -x86_64 /usr/bin/true 2>/dev/null; then arch -x86_64 "$bin" -version | head -n 1 | sed 's/^/    runs: /'
    fi
    # The signature changed the file, so build-info.txt records the signed binary's hash (release checks compare it).
    set_binary_hash "$OUT_ROOT/$t" "$bin"
    log "  $t: signed, notarized, checked. (A bare binary cannot be stapled; Gatekeeper checks online.)"
    did=1
  done
  [ "$did" = "1" ] || die "Nothing to sign. Build a mac target first."
  log
  log "Do not edit, strip or re-sign the signed binaries; copy them as they are."
}

# ---------------------------------------------------------------------------

report_out() {
  log
  log "Build root: $BUILD_ROOT"
  log "Output:     $OUT_ROOT"
}

usage() {
  sed -n '6,27p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-1}"
}

main() {
  [ $# -ge 1 ] && [ $# -le 2 ] || usage 1
  [ $# -eq 1 ] || [ "$1" = "sign-mac" ] || usage 1
  case "$1" in
    mac-arm64|mac-x64|win-x64)
      preflight "$1"
      build_target "$1"
      write_sources_txt
      report_out
      ;;
    all)
      preflight $ALL_TARGETS
      local t
      for t in $ALL_TARGETS; do build_target "$t"; done
      write_sources_txt
      report_out
      ;;
    download)
      need curl ""; need shasum ""
      fetch_sources $(lock_keys)
      write_sources_txt
      report_out
      ;;
    sources)
      need curl ""; need shasum ""; need tar ""
      step_sources
      report_out
      ;;
    sign-mac)
      step_sign_mac "${2:-all}"
      report_out
      ;;
    clean)
      rm -rf "$WORK_ROOT"
      log "Removed $WORK_ROOT (downloaded sources and out/ are kept)"
      ;;
    -h|--help|help)
      usage 0
      ;;
    *)
      usage 1
      ;;
  esac
}

main "$@"
