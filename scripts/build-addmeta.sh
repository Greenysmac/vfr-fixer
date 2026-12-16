#!/usr/bin/env bash
# Builds the Mac metadata helper from native/addmeta.swift into src/bin/mac/vfr-addmeta:
# a universal (arm64 + x86_64) binary, signed with the Developer ID certificate and the hardened
# runtime, notarized by Apple, and checked with spctl. src/bin/ is gitignored, so a fresh clone runs
# this (npm run build:addmeta) before npm run release:package.
#
# Needs: Xcode command line tools, the Developer ID Application certificate in the login keychain,
# and either a notarytool keychain profile named AC_PASSWORD or an App Store Connect API key named by
# NOTARY_KEY (path to the .p8), NOTARY_KEY_ID and NOTARY_ISSUER, which is used when all three are set.
# The identity, "Developer ID Application: Your Name (TEAMID)", comes from VFR_SIGN_IDENTITY or, when that isn't set, from the
# first line of scripts/signing.local (untracked).
set -euo pipefail

PROFILE="AC_PASSWORD"
if [[ -n "${NOTARY_KEY:-}" && -n "${NOTARY_KEY_ID:-}" && -n "${NOTARY_ISSUER:-}" ]]; then
  NOTARY_AUTH=(--key "$NOTARY_KEY" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER")
else
  NOTARY_AUTH=(--keychain-profile "$PROFILE")
fi
TARGET_OS="macos12"   # addmeta.swift uses the async AVFoundation load APIs, which need macOS 12

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_file="$repo/native/addmeta.swift"
out_dir="$repo/src/bin/mac"
out="$out_dir/vfr-addmeta"

die() { echo "build-addmeta stopped: $*" >&2; exit 1; }

IDENTITY="${VFR_SIGN_IDENTITY:-}"
if [[ -z "$IDENTITY" && -f "$repo/scripts/signing.local" ]]; then
  IDENTITY="$(awk '!/^[[:space:]]*(#|$)/ { sub(/^[[:space:]]+/, ""); sub(/[[:space:]]+$/, ""); print; exit }' "$repo/scripts/signing.local")"
fi
[[ -n "$IDENTITY" ]] || die "no signing identity. Set VFR_SIGN_IDENTITY to \"Developer ID Application: Your Name (TEAMID)\", or put that line in scripts/signing.local."
team_re='\(([A-Z0-9]{10})\)$'
[[ "$IDENTITY" =~ $team_re ]] || die "the signing identity \"$IDENTITY\" doesn't end in a team ID in parentheses, as in \"Developer ID Application: Your Name (TEAMID)\"."

[[ "$(uname -s)" == "Darwin" ]] || die "this builds a Mac binary and has to run on a Mac"
[[ -f "$source_file" ]] || die "$source_file is missing"

work="$(mktemp -d "${TMPDIR:-/tmp}/vfr-addmeta.XXXXXX")"
trap 'rm -rf "$work"' EXIT

# The SHA-256 of native/addmeta.swift goes into the binary, so `vfr-addmeta --source-hash` says what it was built from and
# the release check (scripts/package-release.mjs) can refuse a helper built from an older source. The hash is of the file
# as it is in the repo; a copy with the hash filled in is what gets compiled.
source_hash="$(shasum -a 256 "$source_file" | awk '{print $1}')"
[[ "$source_hash" =~ ^[0-9a-f]{64}$ ]] || die "could not hash $source_file"
[[ "$(grep -c '__SOURCE_HASH__' "$source_file")" == "1" ]] || die "$source_file must hold the __SOURCE_HASH__ placeholder exactly once"
stamped="$work/addmeta.swift"
sed "s/__SOURCE_HASH__/$source_hash/" "$source_file" > "$stamped"

echo "== Compile arm64 and x86_64 (source $source_hash)"
swiftc -O -target "arm64-apple-$TARGET_OS" "$stamped" -o "$work/vfr-addmeta-arm64"
swiftc -O -target "x86_64-apple-$TARGET_OS" "$stamped" -o "$work/vfr-addmeta-x86_64"

echo "== Make the universal binary"
lipo -create "$work/vfr-addmeta-arm64" "$work/vfr-addmeta-x86_64" -output "$work/vfr-addmeta"
archs="$(lipo -archs "$work/vfr-addmeta")"
[[ " $archs " == *" arm64 "* && " $archs " == *" x86_64 "* ]] || die "universal binary has architectures: $archs"

built_hash="$("$work/vfr-addmeta" --source-hash)" || die "the built helper doesn't answer --source-hash"
[[ "$built_hash" == "$source_hash" ]] || die "the built helper says its source is '$built_hash', not $source_hash"

echo "== Sign with Developer ID (hardened runtime, timestamp)"
codesign --force --sign "$IDENTITY" --options runtime --timestamp "$work/vfr-addmeta"
codesign --verify --strict "$work/vfr-addmeta"

echo "== Notarize (this waits for Apple)"
ditto -c -k --keepParent "$work/vfr-addmeta" "$work/vfr-addmeta.zip"
submit_out="$(xcrun notarytool submit "$work/vfr-addmeta.zip" "${NOTARY_AUTH[@]}" --wait --output-format plist)" \
  || die "notarytool submit failed: $submit_out"
status="$(plutil -extract status raw -o - - <<<"$submit_out")"
submission_id="$(plutil -extract id raw -o - - <<<"$submit_out")"
if [[ "$status" != "Accepted" ]]; then
  log_out="$(xcrun notarytool log "$submission_id" "${NOTARY_AUTH[@]}" 2>&1 || true)"
  die "notarization status is '$status', not Accepted. Apple's log:
$log_out"
fi
echo "notarization $submission_id: $status"

echo "== Check the result"
sign_info="$(codesign -dvv "$work/vfr-addmeta" 2>&1)"
[[ "$sign_info" == *"Authority=$IDENTITY"* ]] || die "not signed by $IDENTITY"
[[ "$sign_info" =~ flags=0x[0-9a-f]+\([^\)]*runtime ]] || die "the hardened runtime flag is missing"
spctl_status=0
spctl_out="$(spctl -a -vvv -t install "$work/vfr-addmeta" 2>&1)" || spctl_status=$?
echo "$spctl_out"
[[ "$spctl_out" == *"source=Notarized Developer ID"* ]] || die "spctl -t install does not show source=Notarized Developer ID (exit $spctl_status)"

[[ "$("$work/vfr-addmeta" --source-hash)" == "$source_hash" ]] || die "the signed helper no longer reports source $source_hash"

mkdir -p "$out_dir"
cp "$work/vfr-addmeta" "$out"
chmod 755 "$out"
echo "built $out ($archs)"
