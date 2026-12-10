#!/usr/bin/env bash
# Puts the TypeScript language server on this computer if it does not have it. The
# typescript-lsp plugin needs it to give Claude go-to-definition, find-references and
# error checking for TypeScript and JavaScript files.
#
# It goes in its own folder (~/.local/share/claude-typescript-lsp) with its own copy of
# TypeScript 5.9.3, so any TypeScript already on the computer is left alone. The language
# server cannot use TypeScript 7 yet; in a TypeScript 7 project it uses its own copy.
#
# Never stops a session from starting: on any problem it exits quietly.

SERVER_VERSION="6.1.0"
TYPESCRIPT_VERSION="5.9.3"

PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v typescript-language-server >/dev/null 2>&1 && exit 0
command -v npm >/dev/null 2>&1 || exit 0

DIR="$HOME/.local/share/claude-typescript-lsp"
mkdir -p "$DIR" "$HOME/.local/bin" || exit 0
npm install --silent --no-audit --no-fund --prefix "$DIR" \
  "typescript-language-server@$SERVER_VERSION" "typescript@$TYPESCRIPT_VERSION" >/dev/null 2>&1 || exit 0

ln -sf "$DIR/node_modules/.bin/typescript-language-server" "$HOME/.local/bin/typescript-language-server"
exit 0
