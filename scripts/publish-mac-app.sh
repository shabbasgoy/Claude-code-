#!/bin/bash
# Posts the Mac install file on the repository's Releases page, once for each version.
# Run by the automatic build after the install file has been checked. A version that is already
# posted is left alone: raise "version" in package.json to post a new one.
set -euo pipefail

DMG="${1:?usage: publish-mac-app.sh <path to the .dmg>}"
VERSION="$(node -p "require('./package.json').version")"
TAG="v$VERSION"

if gh release view "$TAG" >/dev/null 2>&1; then
  echo "::notice title=Mac install file::Version $VERSION is already posted. Raise the version in package.json to post this build."
  exit 0
fi

gh release create "$TAG" "$DMG" \
  --target "$GITHUB_SHA" \
  --title "Slingin Equipment HUB $VERSION" \
  --notes-file docs/install-on-a-mac.md \
  --latest
echo "::notice title=Mac install file::Posted version $VERSION."
