#!/usr/bin/env bash
# Runs before each terminal command Claude wants to run. Hands the command to RTK, which
# swaps in its shorter-output version where it has one (for example "git status" becomes
# "rtk git status"). If RTK is not on this computer, the command runs unchanged.

PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v rtk >/dev/null 2>&1 || exit 0
exec rtk hook claude
