# Slingin Equipment HUB

One Mac window for running Slingin orders: the website, the website admin,
Xero, Stripe and Claude as tabs, with MailCraft one click away.

## What works now

- Seven tabs: Dashboard, Website, Admin, Xero, Stripe, Mail, Claude.
- Website, Admin, Xero, Stripe and Claude are the real sites, inside the hub's
  window. Each keeps its sign-in between runs. The website and its admin share
  one sign-in.
- Back, forward, reload, "tab home" and "open in my normal browser" buttons.
- A link to somewhere outside a tab's own site opens in your normal browser,
  so a signed-in tab only ever shows its own site.
- If a page has unsaved changes when you reload, leave or close it, or when
  you quit the hub, the hub asks first ("Leave Xero?"), as a browser would.
  Choosing **Stay** keeps the hub open with that page as it was.
- The Mail tab starts MailCraft, or brings it to the front if it is running.
- The Dashboard lists what is waiting for you: website quote requests and
  orders, Stripe payment notices, and Xero's "could not deliver" notices.
  **Open** shows the email in MailCraft and takes the item off the list.
- Red numbers count those waiting items: all of them on the Dashboard tab and
  the Dock icon, website items on Admin, payments on Stripe, Xero notices on
  Xero. Each goes down as an item is opened. The Mail tab shows unread mail.
- A Mac notification when any of those arrives. See
  [Notifications](#notifications-and-the-dock-badge).
- A **test order** on the Dashboard. See [Test order](#test-order).

## What is not built yet

- The hub does not sign in to Xero or Stripe itself. It cannot yet create a
  quote, invoice or purchase order in Xero, read a payment from Stripe, or
  send an email. You still do those in the Xero and Stripe tabs.
- So there is no per-order status yet (invoiced, paid, purchase order sent).
- The Xero and Stripe numbers come from the emails those services send you,
  not from Xero and Stripe directly. A payment with no email is not counted.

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

The hub looks at MailCraft every 20 seconds for unread emails of four kinds.
Each one is a waiting item.

| Email | From | Shows on |
|---|---|---|
| `Quote request: …` | the website's orders address | Admin |
| `NEW ORDER SL-… ` | the website's orders address | Admin |
| `Payment of … from … for …` | Stripe (`notifications@stripe.com`) | Stripe |
| `Xero message delivery failure notification` | Xero (`messaging-service@post.xero.com`) | Xero |

Other emails from those senders, such as Xero's copies of the invoices it
sends out, are not counted.

- **Dock badge and Dashboard tab**: how many items are waiting in all.
- **Admin, Stripe and Xero tabs**: how many of that kind are waiting.
- Every number goes down when you press Open on an item, or read its email in
  MailCraft.
- **Mail tab**: how many unread messages are in the inbox, of any kind.
- **Notifications**: one banner per new item, kept in Notification Centre.
  Clicking it brings the hub forward on the Dashboard. When the hub starts with
  items already waiting, it shows one summary instead of one banner each.
- If MailCraft reports that an email failed its sender checks, the item is
  still listed, marked "sender not verified". Check it before acting on it.

What it needs:

- **The installed app.** macOS only delivers notifications from a signed app,
  so use the app made by `npm run package`. Run with `npm start`, the lists and
  tab numbers work but banners may not appear.
- **Your permission.** The first notification makes macOS ask. To change it
  later: System Settings › Notifications › Slingin Equipment HUB. Switch on
  Allow notifications and Badges. The Dock number also depends on this.
- **MailCraft open, started by the hub.** See below.
- **The hub running.** Closing the hub's window is fine on a Mac. The window
  is only hidden, the tabs stay signed in, and the hub keeps watching from the
  Dock. After Quit (⌘Q) nothing is watched, and what arrived meanwhile is
  shown as one summary the next time the hub starts.

The Dashboard has a "Send a test notification" button, and says whether it is
watching or why not.

This has been run end to end on Linux with a test mailbox and made-up emails
of each kind. Notifications, the Dock badge and the built app have not yet
been tried on a Mac.

## Test order

**Run a test order** on the Dashboard takes one made-up order through every
step and shows the result:

1. a quote request arrives from the website
2. a quote is prepared at the website's prices
3. an invoice is made and emailed to the customer
4. the payment is confirmed
5. a purchase order is made at the supplier's prices and emailed to the
   supplier, for delivery straight to the customer

Between the steps it tries to break the rules and shows that each one held: no
purchase order before the payment is confirmed, a short payment is not
accepted, nothing is sent twice (not even by a double click), and neither side
sees the other's prices.

It then puts three practice items on the waiting list (Admin, Stripe, Xero) so
you can watch the numbers and notifications work. **Mark as opened** takes
each one off.

It is a practice run. The customer, supplier, products and prices are
invented, document numbers start with `TEST-`, and stand-ins are used in place
of Xero, Stripe and email. Nothing is created in Xero, charged in Stripe or
emailed to anyone. It proves the hub's own steps and rules, not your Xero or
Stripe accounts.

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

Sign in to Xero and Stripe with an email address and password, and to Claude
with the code it emails you. "Sign in with Google" inside a tab opens in your
normal browser instead and will not sign the tab in, because Google does not
allow sign-in from inside other programs.

The Claude tab is claude.ai, the same as in a browser. Claude there cannot see
or change the other tabs. If claude.ai shows a "verify you are human" box,
tick it. If it will not let you past, use the button at the top right to open
Claude in your normal browser.

The installed app keeps each tab's sign-in cookies encrypted with a key in
your Mac's Keychain. The first time, macOS may ask to let "Slingin Equipment
HUB Safe Storage" use the Keychain. Choose Always Allow.

## Keyboard

| Keys | Does |
|---|---|
| ⌘1 to ⌘7 | Switch tab |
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
- `src/main/notify/`: recognising the emails, counting what is waiting,
  deciding what to announce. `SLINGIN_HUB_WEBSITE_SENDERS`,
  `SLINGIN_HUB_STRIPE_SENDERS` and `SLINGIN_HUB_XERO_SENDERS` override the
  addresses each kind of email comes from (comma-separated).
- `src/engine/`: the order steps and their rules (`flow.ts`), the documents
  and emails (`documents.ts`), and the practice stand-ins for Xero, Stripe and
  email (`connectors.ts`). Real connections implement the same three
  interfaces. `test-order.ts` is the practice run.
- `src/main/shell-rules.ts`: window and pop-up rules.
- `src/main/main.ts`: the window.
- `src/renderer/`: the tab strip and the program's own pages.
- `build/icon.png`: the app icon (drawn in `build/icon.svg`).

This repository is public. Never commit customer data, prices, keys or tokens.
