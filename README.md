# Slingin Equipment HUB

One Mac window for running Slingin: the website, the website admin, Xero,
Stripe, Claude and Google Workspace (Gmail, Calendar, Drive) as tabs, with
MailCraft one click away.

## What works now

- Ten tabs: Dashboard, Website, Admin, Xero, Stripe, Mail, Claude, Gmail,
  Calendar, Drive.
- Website, Admin, Xero, Stripe, Claude, Gmail, Calendar and Drive are the real
  sites, inside the hub's window. Each keeps its sign-in between runs. The
  website and its admin share one sign-in, and Gmail, Calendar and Drive share
  one Google sign-in. See [Gmail, Calendar and Drive](#gmail-calendar-and-drive).
- Every site tab is live while the hub is open. All of them load as the hub
  starts, not when their tab is first clicked, and keep running at full speed
  out of sight, so a new email, payment or message is already there when you
  switch to the tab. (The Mail tab waits until you choose it, because choosing
  it starts MailCraft.) This uses more memory than loading one tab at a time:
  roughly what eight browser tabs use.
- A tab out of sight cannot open anything: no window, and nothing in your
  normal browser, because nobody is looking at it. If a site sends its tab to
  another site as it loads, the tab waits blank until you choose it, then
  tries the site again in front of you.
- Back, forward, reload, "tab home" and "open in my normal browser" buttons.
- A link to somewhere outside a tab's own site opens in your normal browser,
  so a signed-in tab only ever shows its own site.
- A report, PDF or preview that a site opens in a new window gets its own
  window, kept on that site. Only the site's own pages can open one: an advert
  or widget from another site inside the page cannot. A new window that only
  started a download, or only led to another site (including one opened empty
  and then sent there), closes by itself. The hub keeps at most eight such
  windows open; past that, the next one opens in your normal browser.
- If a page has unsaved changes when you reload, leave or close it, or when
  you quit the hub, the hub asks first ("Leave Xero?"), as a browser would.
  Every open tab and window is asked before any of them is closed, so
  choosing **Stay** leaves all of them exactly as they were. A page that is
  too busy to answer within five seconds is asked about by name ("Xero is not
  answering"). Only the page itself can be "not answering": something another
  site has put inside it (a sign-in button, a robot check) that says nothing
  does not hold up Quit. And only a page you have typed or clicked in is
  asked at all. A page you have only looked at has nothing of yours to lose,
  so it closes without a question, as it would in a browser. Typing into a
  box another site has put in the page (a card or enquiry form, say) counts
  as using the page. Shortcut keys such as ⌘1 or ⌘R do not.
- If a page cannot be loaded, the tab says so with a **Try again** link.
  Reload tries the same address again, and Back returns to the page you were
  on before.
- If a page stops working (its part of the program crashes), the tab says
  "stopped working" with a **Load it again** link. Anything typed into that
  page and not saved is lost; the other tabs are not affected.
- If a page closes itself, its tab opens again on its first page.
- Sites in the tabs may copy to the clipboard and go full screen. The camera,
  microphone, location and notifications are refused.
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

Download the install file:
**[Slingin-Equipment-HUB-mac.dmg](https://github.com/shabbasgoy/Claude-code-/releases/latest/download/Slingin-Equipment-HUB-mac.dmg)**

It is one file for both kinds of Mac, Apple silicon and Intel. It needs
macOS 13 (Ventura) or newer: Apple menu › About This Mac shows which you have.

1. Open the downloaded file and drag **Slingin Equipment HUB** onto
   **Applications**.
2. Open it from Applications. The first time, macOS stops it, because the app
   is not yet signed with an Apple developer certificate. Press **Done**, open
   **System Settings › Privacy & Security**, scroll down to Security and press
   **Open Anyway**. After that it opens normally.

The full steps, and what to do if there is no Open Anyway button, are in
[docs/install-on-a-mac.md](docs/install-on-a-mac.md). Every version that has
been posted is on the
[Releases page](https://github.com/shabbasgoy/Claude-code-/releases).

The install file is made automatically. Each time the code changes, GitHub
runs the tests on one of its Macs, builds the file, opens it and starts the
app from it on an Apple silicon Mac and on an Intel Mac, and reads the app's
window to see that it is not blank. A file is posted once for each version
number, and only if all of that passed: the download changes when the version
number goes up, not with every change. The app does not update itself;
[docs/install-on-a-mac.md](docs/install-on-a-mac.md) says how to move to a
newer version. See also [For developers](#for-developers).

### Or build it yourself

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

An app you build this way is signed on your own Mac, without an Apple
developer certificate. Built and used on the same Mac, it opens normally. A
copy taken to another Mac is blocked the first time, like the download above:
try to open it, then go to System Settings › Privacy & Security and press
Open Anyway.

### Check it on your Mac

The hub's tests run on Linux and, each time the code changes, on one of
GitHub's Macs. To run them on your own Mac, in the folder you made under
[Or build it yourself](#or-build-it-yourself):

```
npm test
npm run test:app
```

`npm test` takes a few seconds. `npm run test:app` takes about three minutes
and opens and closes the hub's window many times, so leave the Mac alone while
it runs. It uses made-up pages and a stand-in for MailCraft: it does not load
the real sites, touch your mailbox or need you to be signed in to anything.
Each should finish with every test passed.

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
- Open shows the email in MailCraft whatever MailCraft was showing (its
  Calendar, People, Tasks or File view). If something is in the way there (a
  message you are part-way through writing in the reading pane, the reading
  pane switched off, an open dialog), the hub says so and the item stays on
  the list, unread, until you press Open again.
- **Mail tab**: how many unread messages are in the inbox, of any kind.
- **Notifications**: one banner per new item, kept in Notification Centre.
  Clicking it brings the hub forward on the Dashboard. When the hub starts with
  items already waiting, it shows one summary instead of one banner each.
- If MailCraft reports that an email failed its sender checks, the item is
  still listed, marked "sender not verified". Check it before acting on it.
- The hub sees the inbox through MailCraft's own list. A filter in
  MailCraft's window (Flagged, Has attachments, To me) hides mail from that
  list, and so does MailCraft's Gmail Categories layout, which lists one
  category at a time. While either is on, the Dashboard says "Not watching:
  MailCraft is showing only part of the inbox" and keeps the last list it
  had, rather than showing nothing waiting. Switch it off and the hub
  carries on at its next look. The Unread filter, "Show as Conversations",
  sorting and folded groups make no difference.

What it needs:

- **The installed app.** macOS only delivers notifications from a signed app,
  so use the installed app (the download, or one made by `npm run package`).
  Run with `npm start`, the lists and tab numbers work but banners may not
  appear.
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
of each kind, and is checked there by the tests described under
[For developers](#for-developers). The same tests pass on one of GitHub's
Macs, including hiding the window on close, and the app from the install file
starts there. No person has tried it on a Mac yet. So the notification
banners, the Dock badge, the first-time steps for a downloaded copy, real
sign-ins and MailCraft on a Mac are still to be seen working.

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
it to Applications. MailCraft's downloads are not signed yet either, so macOS
stops it the first time, as it stops the hub. Let it through the same way:
press **Done**, then **System Settings › Privacy & Security › Open Anyway**
(the full steps are in [docs/install-on-a-mac.md](docs/install-on-a-mac.md);
on macOS 13 or 14, right-clicking it and choosing Open also works). If macOS
says it is damaged, use the Terminal line from those steps with
`/Applications/MailCraft.app` as the name. Then add your mail account in it.

The Mail tab looks for `/Applications/MailCraft.app`. If yours is somewhere
else, set `SLINGIN_HUB_MAILCRAFT` to the full path of the program inside it
(`…/MailCraft.app/Contents/MacOS/MailCraft`) before starting the hub.

The hub starts MailCraft when the hub itself starts, with MailCraft's control
port on (port 7991, or `SLINGIN_HUB_MAILCRAFT_PORT`). That port is how the hub
brings MailCraft's window to the front, reads which emails are unread, and
opens an email for you. It only accepts connections from this Mac.

The hub starts MailCraft with the port in its narrower, assistant-only mode
(`MAILCRAFT_CONTROL_AGENTS_ONLY=1`). In that mode a program using the port can
read mail, show an email and mark it read, which is all the hub does.
Sending and deleting are put to you in MailCraft's window first, and saving
files to a place the program names is refused. MailCraft is started once,
however many times it is asked for while it is still coming up.

If MailCraft was already open, started from the Dock, the hub cannot use the
port: the Mail tab still switches you to MailCraft, but the hub cannot count
new mail or notify you. Quit MailCraft and open it from the hub. The Dashboard
says "Not watching" when this is the case.

To stop the hub starting MailCraft by itself, set `SLINGIN_HUB_START_MAILCRAFT=0`.

## Signing in

Sign in to Xero and Stripe with an email address and password, and to Claude
with the code it emails you. "Sign in with Google" inside the Xero, Stripe or
Claude tab opens in your normal browser instead and will not sign that tab in:
each tab is kept to its own site, and Google's sign-in page is not part of
Xero, Stripe or Claude.

## Gmail, Calendar and Drive

The three Google tabs are mail.google.com, calendar.google.com and
drive.google.com, the same as in a browser. Sign in once, in any of the
three, and all three are signed in. Sign in to the business account first:
the tabs open on the first account signed in.

Google can refuse a sign-in from a program that is not a browser ("Couldn't
sign you in. This browser or app may not be secure"). The hub tells Google
honestly what it is and does not pretend to be Chrome, which Google's rules
forbid; others report that Google accepts sign-ins made this way. **This has
not been tried with a real account yet**, because only you can sign in to
yours. If Google refuses, use the button at the top right of the tab to open
Gmail, Calendar or Drive in your normal browser; everything else in the hub
is unaffected.

What to expect in these tabs:

- A document, spreadsheet or presentation opened from Drive gets its own
  window. So does a file's preview.
- A link in an email opens in your normal browser, like any link that leaves
  a tab's own site.
- If nobody is signed in, Google sends visitors to its sales pages. The tab
  shows Google's sign-in page instead.
- If the sign-in offers a passkey, Touch ID or a security key and then waits
  for ever, choose **Try another way** and use your password or the prompt on
  your phone. Those need an app signed with an Apple developer certificate.
- Google Meet does not work inside the hub, because sites in the tabs may not
  use the camera or microphone. A Meet link opens in your normal browser.
- Gmail's own new-mail pop-ups and Calendar's reminders do not appear:
  notifications from sites are refused. The hub's own notifications (quote
  requests, orders, payments) are not affected.
- In Docs and Sheets, paste with ⌘V. **Edit › Paste** in the document's own
  menu asks to read the clipboard, which sites in the tabs may not do.
- The Gmail tab shows no red number. The numbers on the tabs come from
  MailCraft.
- Google asks you to sign in again every so often (every 14 days for a
  Workspace account, unless your Workspace settings say otherwise).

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
| ⌘1 to ⌘9 | Switch to one of the first nine tabs (Drive, the tenth, is clicked or chosen from the View menu) |
| ⌘[ and ⌘] | Back and forward |
| ⌘R | Reload the tab |
| ⇧⌘H | Back to the tab's first page |
| ⌘= ⌘- ⌘0 | Zoom |

## For developers

```
npm test           # unit tests
npm run test:app   # builds the hub, then drives the real window through its scenarios
npm run coverage   # unit tests, with how much of the code they ran
npm run typecheck
npm run build      # bundles into dist/
```

`npm run test:app` needs a screen. On Linux without one, run
`xvfb-run -a npm run test:app`.

Every push to the working branch also runs on GitHub
(`.github/workflows/mac-app.yml`): the type check, the unit tests and the app
scenarios on a Mac, then the install file is built there, checked on that Mac
and on an Intel Mac (`scripts/check-mac-app.sh`, which starts the app, reads
its window with `scripts/look-at-hub.mjs` and then uses it with
`scripts/try-hub.mjs`: a test order from the Dashboard, the practice items
marked as opened, every tab but Mail pressed), and posted on the Releases
page if that version is not there yet (`scripts/publish-mac-app.sh`). To post
a new version, raise `version` in `package.json`.

- `src/main/tabs.ts`: the tab list. Add a site here. A tab names the domains
  it may browse, where its sign-in is kept, and optionally `identity: 'own'`
  (it tells its site what the hub really is, rather than looking like plain
  Chrome) and `signedOut` (the sign-in page to show when the site sends a
  signed-out visitor somewhere outside the tab). The Google tabs use both.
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
- `src/main/shell-rules.ts`: window, pop-up, permission and closing rules.
- `src/main/error-page.ts`: the "could not be loaded" and "stopped working"
  pages, and what Back and Reload do around them.
- `src/main/main.ts`: the window.
- `tests/app/`: the scenarios that drive the real hub. `hub.ts` starts the
  built hub with its own empty profile and runs a stand-in for MailCraft
  (`fake-mailcraft.ts`). `test-sites.cjs` is loaded into the hub before its
  own code and serves made-up pages in place of every site, so no real site
  or mailbox is touched even though the hub opens every site as it starts. `SLINGIN_HUB_MAILCRAFT_SETTINGS` names the
  folder the hub reads MailCraft's control key from; the tests point it at
  their own.
- `src/renderer/`: the tab strip and the program's own pages.
- `build/icon.png`: the app icon (drawn in `build/icon.svg`).

This repository is public. Never commit customer data, prices, keys or tokens.
