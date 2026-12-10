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
- The Dashboard lists website quote requests and orders whose emails have not
  been opened yet. **Open** shows the email in MailCraft and takes it off the
  list.
- A red number on the Dashboard tab and on the Dock icon counts those waiting
  items, and goes down as each is opened. The Mail tab shows unread mail.
- A Mac notification when a quote request or order arrives. See
  [Notifications](#notifications-and-the-dock-badge).

## What is not built yet

- Invoice, payment and purchase order status for each quote or order.
- Nothing is created in Xero, read from Stripe, or emailed automatically.
- Badges for Xero and Stripe. They need the connections above first.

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

The app is signed on your own Mac when it is built, without an Apple developer
certificate. Built and used on the same Mac, it opens normally. A copy taken to
another Mac is blocked the first time: try to open it, then go to System
Settings › Privacy & Security and press Open Anyway.

## Notifications and the Dock badge

The hub looks at MailCraft every 20 seconds for unread emails from the
website's orders address with a subject starting `Quote request:` or
`NEW ORDER`. Each one is a waiting item.

- **Dock badge and Dashboard tab**: how many items are waiting. The number goes
  down when you press Open on an item, or read its email in MailCraft.
- **Mail tab**: how many unread messages are in the inbox, of any kind.
- **Notifications**: one banner per new item, kept in Notification Centre.
  Clicking it brings the hub forward on the Dashboard. When the hub starts with
  items already waiting, it shows one summary instead of one banner each.

What it needs:

- **The installed app.** macOS only delivers notifications from a signed app,
  so use the app made by `npm run package`. Run with `npm start`, the lists and
  tab numbers work but banners may not appear.
- **Your permission.** The first notification makes macOS ask. To change it
  later: System Settings › Notifications › Slingin Equipment HUB. Switch on
  Allow notifications and Badges. The Dock number also depends on this.
- **MailCraft open, started by the hub.** See below.
- **The hub running.** Closing the hub's window is fine on a Mac, it keeps
  watching from the Dock. After Quit (⌘Q) nothing is watched, and what arrived
  meanwhile is shown as one summary the next time the hub starts.

The Dashboard has a "Send a test notification" button, and says whether it is
watching or why not.

This has been run end to end on Linux with a test mailbox. Notifications, the
Dock badge and the built app have not yet been tried on a Mac.

## MailCraft

Install MailCraft from the Releases page of
[github.com/UCSLabs/mailcraft](https://github.com/UCSLabs/mailcraft) and drag
it to Applications. MailCraft's downloads are not signed yet either, so
right-click it and choose Open the first time, and add your mail account in it.

The Mail tab looks for `/Applications/MailCraft.app`. If yours is somewhere
else, set `SLINGIN_HUB_MAILCRAFT` to the full path of the program inside it
(`…/MailCraft.app/Contents/MacOS/MailCraft`) before starting the hub.

The hub starts MailCraft when the hub itself starts, with MailCraft's control
port on (port 7991, or `SLINGIN_HUB_MAILCRAFT_PORT`). That port is how the hub
brings MailCraft's window to the front, reads which emails are unread, and
opens an email for you. It only accepts connections from this Mac.

If MailCraft was already open, started from the Dock, the hub cannot use the
port: the Mail tab still switches you to MailCraft, but the hub cannot count
new mail or notify you. Quit MailCraft and open it from the hub. The Dashboard
says "Not watching" when this is the case.

To stop the hub starting MailCraft by itself, set `SLINGIN_HUB_START_MAILCRAFT=0`.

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
- `src/main/notify/`: recognising website emails, counting what is waiting,
  deciding what to announce. `SLINGIN_HUB_WEBSITE_SENDERS` overrides the
  address the website's emails come from (comma-separated).
- `src/main/main.ts`: the window.
- `src/renderer/`: the tab strip and the program's own pages.
- `build/icon.png`: the app icon (drawn in `build/icon.svg`).

This repository is public. Never commit customer data, prices, keys or tokens.
