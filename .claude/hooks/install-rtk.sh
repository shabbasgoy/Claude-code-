#!/usr/bin/env bash
# Puts RTK (https://github.com/rtk-ai/rtk) in ~/.local/bin if this computer does not have it.
# RTK shortens the output of terminal commands before Claude reads it.
#
# Only one fixed version is ever downloaded, and the download is checked against the
# fingerprints below before anything is installed. To move to a newer version, change
# VERSION and replace the fingerprints with the ones in that release's checksums.txt.
#
# Never stops a session from starting: on any problem it exits quietly and RTK stays off.

VERSION="v1.3.0"

# Claude runs RTK by its short name, so the folder it lives in has to be on the list of
# places the terminal looks for programs. This adds it for the session.
add_to_session_path() {
  [ -n "$CLAUDE_ENV_FILE" ] || return 0
  echo 'export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"' >> "$CLAUDE_ENV_FILE"
}

PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if command -v rtk >/dev/null 2>&1; then
  add_to_session_path
  exit 0
fi

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)
    ASSET="rtk-oss-aarch64-apple-darwin.tar.gz"
    SHA="a6c8188d84e0f412418748febb2fe9ae819bf79974d7822384b072a7f9de10fc" ;;
  Darwin-x86_64)
    ASSET="rtk-oss-x86_64-apple-darwin.tar.gz"
    SHA="ba587b28643cdb883985b9546a8c919ca115f443c18d423549276f3211ae9fcb" ;;
  Linux-x86_64)
    ASSET="rtk-oss-x86_64-unknown-linux-musl.tar.gz"
    SHA="e24a74d05cc66fe7e4eaa31421198314bbb68ad434570141808c58ee2bf4035a" ;;
  Linux-aarch64 | Linux-arm64)
    ASSET="rtk-oss-aarch64-unknown-linux-musl.tar.gz"
    SHA="432098dc93120f5645c6e69c7b2b5bbd50f754fd0139fcac4faa35dcdd71b68e" ;;
  *) exit 0 ;;
esac

TMP="$(mktemp -d)" || exit 0
trap 'rm -rf "$TMP"' EXIT

curl -fsSL --max-time 120 \
  "https://github.com/rtk-ai/rtk/releases/download/$VERSION/$ASSET" -o "$TMP/$ASSET" || exit 0

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL="$(sha256sum "$TMP/$ASSET" | awk '{print $1}')"
else
  ACTUAL="$(shasum -a 256 "$TMP/$ASSET" | awk '{print $1}')"
fi
if [ "$ACTUAL" != "$SHA" ]; then
  echo "install-rtk: the download did not match its fingerprint, so RTK was not installed" >&2
  exit 0
fi

tar -xzf "$TMP/$ASSET" -C "$TMP" || exit 0
BIN="$(find "$TMP" -type f -name rtk | head -n 1)"
[ -n "$BIN" ] || exit 0

mkdir -p "$HOME/.local/bin" && install -m 755 "$BIN" "$HOME/.local/bin/rtk" && add_to_session_path
exit 0
