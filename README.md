# Slingin Equipment HUB

One Mac window for running Slingin orders: the website, the website admin,
Xero and Stripe as tabs, with MailCraft one click away.

## What works now

- Six tabs: Dashboard, Website, Admin, Xero, Stripe, Mail.
- Website, Admin, Xero and Stripe are the real sites. Each keeps its sign-in
  between runs. The website and its admin share one sign-in.
- Back, forward, reload, "tab home" and "open in my normal browser" buttons.
- A link to somewhere outside a tab's own site opens in your normal browser,
  so a signed-in tab only ever shows its own site.
- The Mail tab starts MailCraft, or brings it to the front if it is running.

## What is not built yet

- The Dashboard does not list quotes or orders. It says so on screen.
- Nothing is created in Xero, read from Stripe, or emailed automatically.
- "Open email" and "Reply to customer" buttons for orders.

The design for those parts is in
[docs/superpowers/specs/2026-12-10-slingin-hub-design.md](docs/superpowers/specs/2026-12-10-slingin-hub-design.md).

## Put it on your Mac

1. Install [Node.js](https://nodejs.org) 22 or newer (the macOS installer).
2. Open Terminal and run:

   ```
   git clone https://github.com/shabbasgoy/Claude-code-.git slingin-equipment-hub
   cd slingin-equipment-hub
   git checkout claude/wonderful-wozniak-8ubtv5
   npm install
   npm start
   ```

   `npm start` opens the program straight from the source. Use it to try
   things out.

3. To make a proper app you can keep in Applications:

   ```
   npm run package
   ```

   This writes a `.dmg` into the `release` folder. Open it and drag
   **Slingin Equipment HUB** to Applications.

The app is not signed with an Apple developer certificate. An app you build on
your own Mac opens normally. If you copy the `.dmg` to another Mac, that Mac
will ask before opening it: right-click the app and choose Open the first time.

## MailCraft

Install MailCraft from the Releases page of
[github.com/UCSLabs/mailcraft](https://github.com/UCSLabs/mailcraft) and drag
it to Applications. MailCraft's downloads are not signed yet either, so
right-click it and choose Open the first time, and add your mail account in it.

The Mail tab looks for `/Applications/MailCraft.app`. If yours is somewhere
else, set `SLINGIN_HUB_MAILCRAFT` to the full path of the program inside it
(`…/MailCraft.app/Contents/MacOS/MailCraft`) before starting the hub.

The hub starts MailCraft with its control port on (port 7991, or
`SLINGIN_HUB_MAILCRAFT_PORT`). That port is how the hub brings MailCraft's
window to the front. If MailCraft was already open, started from the Dock, the
Mail tab still switches you to it but cannot use the port until MailCraft has
been quit and opened from the Mail tab.

## Signing in

Sign in to Xero and Stripe with an email address and password. "Sign in with
Google" inside a tab opens in your normal browser instead and will not sign
the tab in, because Google does not allow sign-in from inside other programs.

## Keyboard

| Keys | Does |
|---|---|
| ⌘1 to ⌘6 | Switch tab |
| ⌘[ and ⌘] | Back and forward |
| ⌘R | Reload the tab |
| ⇧⌘H | Back to the tab's first page |
| ⌘= ⌘- ⌘0 | Zoom |

## For developers

```
npm test          # unit tests
npm run typecheck
npm run build     # bundles into dist/
```

- `src/main/tabs.ts`: the tab list. Add a site here.
- `src/main/navigation.ts`: which addresses a tab may open.
- `src/main/mailcraft.ts`: finding, starting and talking to MailCraft.
- `src/main/main.ts`: the window.
- `src/renderer/`: the tab strip and the program's own pages.
- `build/icon.png`: the app icon (drawn in `build/icon.svg`).

This repository is public. Never commit customer data, prices, keys or tokens.
