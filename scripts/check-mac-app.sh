#!/bin/bash
# Checks the Mac install file: opens it, copies the app out of it, starts the app and reads its
# window. The automatic build runs this before it publishes anything. It is safe to run by hand on
# a Mac:  bash scripts/check-mac-app.sh release/*.dmg
# The copy it starts was never downloaded, so macOS's first-open block is not part of this check.
#
# The app is started with its own empty profile and is told not to start MailCraft. It is then
# used the way a person would use it on first opening it (scripts/try-hub.mjs): a test order is run
# from the Dashboard, its practice items are marked as opened, and every tab but Mail is pressed,
# which loads the first page of each site from the internet. Nothing is typed, and nothing is
# signed in to: the profile is empty, so each site shows whatever it shows a stranger.
# Needs Node.js 22 or newer, for the two scripts that look inside the app's window.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"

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
  if [ -n "$PID" ]; then
    # Not asked nicely: an app that is asked to quit may stop to ask a question first.
    kill -9 "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
  fi
  hdiutil detach "$MOUNT" -quiet 2>/dev/null || true
  # A tidy-up that fails must not turn a check that passed into one that failed.
  rm -rf "$WORK" || true
}
trap cleanup EXIT

[ -f "$DMG" ] || fail "no install file at $DMG"
node -e 'process.exit(typeof WebSocket === "undefined" ? 1 : 0)' 2>/dev/null \
  || fail "Node.js 22 or newer is needed to look inside the app's window"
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
echo "Needs macOS: $(plutil -extract LSMinimumSystemVersion raw "$APP/Contents/Info.plist" 2>/dev/null || echo 'not stated') or newer"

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

# Asks the app to quit, the way Quit in the Dock does, and gives it a while to go. The hub writes
# each question it asks to its log. An app that is still there and had asked one is waiting for an
# answer nobody is here to give: the question is shown as a warning and the app is ended. One that
# is still there and had asked nothing would not quit for no reason it gave, and that fails the check.
#    stop_app <label> <its log> [seconds to allow, 20 unless said]
stop_app() {
  local label="$1"
  local log="$2"
  local allowed="${3:-20}"
  local waited=0
  kill "$PID" 2>/dev/null || true
  while kill -0 "$PID" 2>/dev/null && [ "$waited" -lt "$allowed" ]; do
    sleep 1
    waited=$((waited + 1))
  done
  if kill -0 "$PID" 2>/dev/null; then
    kill -9 "$PID" 2>/dev/null || true
    wait "$PID" 2>/dev/null || true
    PID=""
    if ! grep -aq "asked:" "$log"; then
      echo "What the app noted as it was closing ($label):" >&2
      grep -a "\[hub\]\|did not close in time" "$log" | tail -60 >&2 || true
      fail "the app ($label) did not quit within $allowed seconds of being asked to, and had asked nothing"
    fi
    echo "::warning title=Mac install file::the app ($label) did not quit within $allowed seconds of being asked to: it was waiting for an answer"
    echo "Asked to quit ($label), it was still running $allowed seconds later, waiting for an answer to:"
    grep -a "asked:" "$log" | sed 's/^/  /'
    return 0
  fi
  echo "Asked to quit ($label), it quit within $waited seconds."
  wait "$PID" 2>/dev/null || true
  PID=""
}

# 3. Start it, and look inside its window for the names on the tab strip and the programs listed
#    on the Dashboard. Both are drawn by the app's own scripts, so a blank window does not pass.
#    With "use" it is then put through its paces as well: the test order, the waiting list, every tab.
#    start_and_look <label> <seconds to wait> <seconds to quit> <use|look> <how to start it...>
start_and_look() {
  local label="$1"
  local limit="$2"
  local quit_limit="$3"
  local then="$4"
  shift 4
  local profile="$WORK/profile-$label"
  local port=$((9300 + RANDOM % 500))
  local log="$WORK/$label.log"
  local seen=""
  local began=$SECONDS

  SLINGIN_HUB_TRACE=1 SLINGIN_HUB_START_MAILCRAFT=0 "$@" "$BIN" --user-data-dir="$profile" --remote-debugging-port="$port" >"$log" 2>&1 &
  PID=$!
  while [ $((SECONDS - began)) -lt "$limit" ]; do
    if seen="$(node "$HERE/look-at-hub.mjs" "$port" 2>&1)"; then
      echo "Started ($label) in $((SECONDS - began)) seconds. Its window shows:"
      echo "$seen" | sed 's/^/  /'
      if [ "$then" = "use" ]; then
        echo "Using it ($label):"
        local used=""
        if used="$(node "$HERE/try-hub.mjs" "$port" 2>&1)"; then
          echo "$used" | sed 's/^/  /'
        else
          echo "$used" | sed 's/^/  /'
          tail -20 "$log" >&2 || true
          fail "the app started ($label) but did not do what was asked of it: $(echo "$used" | grep -v '^STOPPED' | tail -1)"
        fi
      fi
      stop_app "$label" "$log" "$quit_limit"
      return 0
    fi
    if ! kill -0 "$PID" 2>/dev/null; then
      tail -20 "$log" >&2 || true
      fail "the app stopped by itself when started ($label)"
    fi
    sleep 1
  done
  tail -20 "$log" >&2 || true
  echo "The last look showed: $seen" >&2
  fail "the app started ($label) but its window did not show its tabs and the Dashboard within $limit seconds"
}

HOST="$(uname -m)"
if [ "$HOST" = "arm64" ]; then
  start_and_look "apple-silicon" 60 20 use arch -arm64
  # The Intel part can be run on an Apple silicon Mac that has Rosetta. That first start took
  # over a minute on GitHub's Macs (the Apple silicon part took three seconds), so it is given
  # longer, to start and to quit: it is asked to quit while Rosetta is still translating every site's
  # page as it opens for the first time. How it starts and quits on a real Intel Mac is checked
  # separately, on one, with the ordinary limits.
  if arch -x86_64 /usr/bin/true 2>/dev/null; then
    start_and_look "intel-under-rosetta" 300 90 look arch -x86_64
  else
    echo "Intel part not started: this Mac has no Rosetta."
  fi
else
  start_and_look "intel" 120 20 use arch -x86_64
fi

echo "The install file is good."
