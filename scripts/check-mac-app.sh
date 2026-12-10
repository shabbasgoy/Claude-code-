#!/bin/bash
# Checks the Mac install file the way a person would use it: opens it, copies the app out of it,
# starts the app and looks for its window. The automatic build runs this before it publishes
# anything. It is safe to run by hand on a Mac:  bash scripts/check-mac-app.sh release/*.dmg
#
# The app is started with its own empty profile and is told not to start MailCraft. Only the
# Dashboard is loaded, so no website is opened and nothing is signed in to.
set -euo pipefail

DMG="${1:?usage: check-mac-app.sh <path to the .dmg>}"
APP_NAME="Slingin Equipment HUB"
APP_ID="au.com.slingin.equipmenthub"
WORK="$(mktemp -d)"
MOUNT="$WORK/volume"
PID=""

fail() {
  echo "::error title=Mac install file::$1"
  echo "FAILED: $1" >&2
  exit 1
}

cleanup() {
  if [ -n "$PID" ]; then kill "$PID" 2>/dev/null || true; fi
  hdiutil detach "$MOUNT" -quiet 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT

[ -f "$DMG" ] || fail "no install file at $DMG"
echo "Install file: $DMG ($(du -h "$DMG" | cut -f1))"

# 1. What is inside it.
mkdir -p "$MOUNT"
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MOUNT" -quiet || fail "the install file could not be opened"
[ -d "$MOUNT/$APP_NAME.app" ] || fail "the install file does not hold $APP_NAME.app"
[ -L "$MOUNT/Applications" ] || fail "the install file has no Applications shortcut to drag the app onto"
cp -R "$MOUNT/$APP_NAME.app" "$WORK/"
hdiutil detach "$MOUNT" -quiet || true

APP="$WORK/$APP_NAME.app"
BIN="$APP/Contents/MacOS/$APP_NAME"
[ -x "$BIN" ] || fail "the app has no program to run at Contents/MacOS/$APP_NAME"

# 2. Its name, its signature, and the kinds of Mac it runs on.
FOUND_ID="$(plutil -extract CFBundleIdentifier raw "$APP/Contents/Info.plist")"
[ "$FOUND_ID" = "$APP_ID" ] || fail "the app is named $FOUND_ID inside, not $APP_ID"
echo "Version: $(plutil -extract CFBundleShortVersionString raw "$APP/Contents/Info.plist")"

codesign --verify --deep --strict "$APP" || fail "the app's signature does not hold, so macOS would refuse to start it"
echo "Signature: $(codesign --display --verbose=2 "$APP" 2>&1 | grep -E '^Signature=|^TeamIdentifier=' | tr '\n' ' ')"

ARCHS="$(lipo -archs "$BIN")"
echo "Runs on: $ARCHS"
case "$ARCHS" in *arm64*) ;; *) fail "the app has no Apple silicon part (found: $ARCHS)" ;; esac
case "$ARCHS" in *x86_64*) ;; *) fail "the app has no Intel part (found: $ARCHS)" ;; esac

[ -f "$APP/Contents/Resources/app.asar" ] || fail "the app's own files are missing (Contents/Resources/app.asar)"
[ -f "$APP/Contents/Resources/icon.icns" ] || fail "the app has no icon"

# What macOS will say to someone who downloaded it. Without an Apple developer certificate this is
# "rejected", which is why the install steps include "Open Anyway". Shown for the record only.
echo "Gatekeeper says: $(spctl --assess --type execute -vv "$APP" 2>&1 | tr '\n' ' ' || true)"

# 3. Start it, and look for its two own pages: the strip of tabs and the Dashboard.
start_and_look() {
  local label="$1"
  shift
  local profile="$WORK/profile-$label"
  local port=$((9300 + RANDOM % 500))
  local log="$WORK/$label.log"
  local pages=""

  SLINGIN_HUB_START_MAILCRAFT=0 "$@" "$BIN" --user-data-dir="$profile" --remote-debugging-port="$port" >"$log" 2>&1 &
  PID=$!
  for _ in $(seq 1 60); do
    pages="$(curl -s --max-time 2 "http://127.0.0.1:$port/json/list" || true)"
    if echo "$pages" | grep -q 'chrome\.html' && echo "$pages" | grep -q 'dashboard\.html'; then
      echo "Started ($label): the tab strip and the Dashboard are both showing."
      kill "$PID" 2>/dev/null || true
      wait "$PID" 2>/dev/null || true
      PID=""
      return 0
    fi
    if ! kill -0 "$PID" 2>/dev/null; then
      tail -20 "$log" >&2 || true
      fail "the app stopped by itself when started ($label)"
    fi
    sleep 1
  done
  tail -20 "$log" >&2 || true
  echo "Pages seen: $pages" >&2
  fail "the app started ($label) but its window did not show the tab strip and the Dashboard within a minute"
}

HOST="$(uname -m)"
if [ "$HOST" = "arm64" ]; then
  start_and_look "apple-silicon" arch -arm64
  # The Intel part can be run on an Apple silicon Mac that has Rosetta.
  if arch -x86_64 /usr/bin/true 2>/dev/null; then
    start_and_look "intel" arch -x86_64
  else
    echo "Intel part not started: this Mac has no Rosetta."
  fi
else
  start_and_look "intel" arch -x86_64
fi

echo "The install file is good."
