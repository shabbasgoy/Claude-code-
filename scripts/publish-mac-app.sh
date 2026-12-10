#!/bin/bash
# Posts the Mac install file on the repository's Releases page, once for each version.
# Run by the automatic build after the install file has been checked:
#   publish-mac-app.sh <path to the .dmg> [oldest macOS the app runs on, such as 12.0]
# A version that is already posted is left alone: raise "version" in package.json to post a new one.
set -euo pipefail

DMG="${1:?usage: publish-mac-app.sh <path to the .dmg> [oldest macOS]}"
OLDEST="${2:-}"
[ -f "$DMG" ] || { echo "no install file at $DMG" >&2; exit 1; }

VERSION="$(node -p "require('./package.json').version")"
TAG="v$VERSION"

# "false" for a posted version, "true" for one that is only half posted, nothing when there is none.
HALF_POSTED="$(gh release view "$TAG" --json isDraft --jq .isDraft 2>/dev/null || true)"
if [ "$HALF_POSTED" = "false" ]; then
  echo "::notice title=Mac install file::Version $VERSION is already posted. Raise the version in package.json to post this build."
  exit 0
fi
if [ "$HALF_POSTED" = "true" ]; then
  # An earlier run was stopped between starting the post and finishing it. Nobody can see that
  # half, and it would block this one, so it is cleared away first.
  echo "Version $VERSION was left half posted by an earlier run. Clearing that away and posting again."
  gh release delete "$TAG" --yes
fi

# The notes are the install steps, headed by the oldest macOS the app says it runs on.
NOTES="$(mktemp)"
trap 'rm -f "$NOTES"' EXIT
{
  if [ -n "$OLDEST" ]; then
    echo "For Macs with macOS $OLDEST or newer, Apple silicon or Intel."
    echo
  fi
  cat docs/install-on-a-mac.md
} >"$NOTES"

gh release create "$TAG" "$DMG" \
  --target "$GITHUB_SHA" \
  --title "Slingin Equipment HUB $VERSION" \
  --notes-file "$NOTES" \
  --latest
echo "::notice title=Mac install file::Posted version $VERSION."
