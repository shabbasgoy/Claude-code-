# Slingin Equipment HUB: design

Date: 2026-12-10
Status: shell, notifications (6.6) and the engine's rules with practice connections (6.7) built; real Xero and Stripe connections and the order dashboard not started; open items in section 10 unanswered

This repository is public. Nothing in it may contain customer names,
addresses, prices, supplier costs, keys or tokens. Examples below use
invented data.

## 1. Intent

Slingin sells lifting equipment through its own website. Goods are not held in
stock: the supplier ships straight to the customer. Today the owner works
across five places (the website, the website admin, the mailbox, Xero and
Stripe) and re-types each order by hand: once into a Xero invoice for the
customer and once into a Xero purchase order for the supplier.

Slingin Equipment HUB ("the hub" below) is one desktop program that:

1. puts the website, the website admin, Xero and Stripe in tabs in one window,
   with MailCraft (the owner's mail program) one click away;
2. shows every quote request and order in one list with where it is up to;
3. does the re-typing: it creates the Xero invoice and the supplier purchase
   order from the website's own notification emails, checks the payment in
   Stripe, and sends the documents.

Success is: a paid website order needs no typing at all, a quote request needs
only prices checked and one click, and the owner can see at a glance what is
waiting on a customer, on a payment, or on the supplier.

## 2. Goals, non-goals, anti-goals

Goals

- One window for the website, website admin, Xero, Stripe and a dashboard.
- Pay-now orders: invoice to the customer and purchase order to the supplier
  created and sent without typing, once Stripe confirms the payment.
- Quote requests: an invoice drafted in Xero from the request, the owner checks
  it, the customer is asked to pay, and the supplier purchase order goes out
  once payment is confirmed.
- A clear status for every order and a record of everything the program did.

Non-goals (for now)

- AI agents. The owner has put these off. Section 9 says what is kept ready.
- Changing the website or its admin. The hub only reads what the website
  already emails.
- More than one supplier. One supplier is configured; the data model does not
  forbid more.
- Stock, freight booking, tracking numbers, refunds, credit notes.
- Running while the laptop is off or the program is closed.

Anti-goals (these would make it a failure even if it "works")

- Sending a supplier purchase order for an order that was not paid.
- Creating the same invoice or purchase order twice.
- Sending a customer or supplier a document with wrong prices or a wrong
  delivery address without the owner having had the chance to stop it.
- Keys, tokens or customer data ending up in this public repository.

## 3. What exists today (found, not assumed)

- Website: custom Next.js site hosted on Vercel at slingin.com.au, with an
  admin at /admin. Its code is not available to this project.
- The website emails the business mailbox from an `orders@` address in two
  fixed plain-text formats:

  Quote request. Subject `Quote request: <name> (<n> items)`. Body:

  ```
  QUOTE REQUEST: JANE EXAMPLE

  Name: JANE EXAMPLE
  Phone: N/A
  Email: jane@example.com

  ITEMS (2)
      7 x ABC-123 Example Flat Sling 6t x 4m
     50 x 712345 Example Wire Rope 10mm

  MESSAGE
  Nothing given.
  ```

  It has product codes and quantities. It has no prices and no delivery
  address.

  Paid order. Subject `NEW ORDER SL-<number> — $<total> — <customer>`. Body:

  ```
  NEW ORDER SL-1000 — $110.00 inc GST
  ... Reference: pi_XXXXXXXX

  CUSTOMER
  Name: Jane Example - Example Pty Ltd
  Email: jane@example.com
  Phone: +61400000000
  Address: 1 Example Road, Suburb, WA, 6000

  1) XERO INVOICE — our codes, retail prices INC GST
  CODE QTY UNIT LINE ITEM
  ABC-123 2 $55.00 $110.00 Example Flat Sling 6t x 4m

  Items subtotal (inc GST): $110.00
  Shipping (<method>): $0.00
  ORDER TOTAL (inc GST): $110.00

  2) SUPPLIER PURCHASE ORDER (<supplier>) — supplier SKUs, costs EX GST (as imported)
  SKU QTY COST EA LINE ITEM
  ABC-123 2 $30.00 $60.00 Example Flat Sling 6t x 4m

  PO total (ex GST): $60.00

  Stripe reference: pi_XXXXXXXX
  ```

  It has everything both documents need, plus the Stripe payment reference.

- Prices. The owner's rule: customers are charged the prices shown on the
  website; the supplier is sent purchase orders at the prices Slingin has
  agreed with the supplier. The website is the source of truth for both. Each
  product has a public page at `slingin.com.au/p/<code>` that publishes its
  code and retail price including GST in machine-readable form (checked: the
  price there equals the price in a paid-order email). There are about 3,000
  products. Supplier costs are not public; they appear only in paid-order
  emails and inside the website admin.
- Mailbox: Google Workspace. The owner reads it in MailCraft
  (github.com/UCSLabs/mailcraft), a native desktop mail program in public
  beta. MailCraft signs in to Google on the desktop, and when started with
  `--control <port>` it accepts commands from other programs on the same
  computer (search, open, new message, attach, send). Its browser build cannot
  reach a Google mailbox.
- Xero: invoices are numbered `INV-nnnn`, purchase orders `PO-nnnn`. Purchase
  orders are emailed to the supplier's sales contact with others copied in.
  Xero already sends customers invoice reminders.
- Stripe: takes the website's card payments.
- This repository is empty.

## 4. Approaches considered

A. A web dashboard, hosted. One page with the hub's own view of quotes,
   orders, invoices and payments; Xero and Stripe open in new browser tabs.
   Runs around the clock and works on a phone. It cannot show the real Xero
   or Stripe screens inside it, because those sites refuse to be embedded in
   another web page.

B. A desktop program with the real sites in tabs. Chosen by the owner. A
   desktop program is its own browser, so the real Xero, Stripe and website
   screens load in tabs. Costs: it works on one computer, and the automation
   only runs while it is open.

C. No program, only connected automations (Zapier or Make). Cheapest to
   start, but there is no single place to look, there are monthly fees, and
   reading the emails reliably is fragile.

The owner picked B, with Xero and Stripe inside the program and MailCraft
integrated.

## 5. Decisions the owner made

- Desktop program (approach B).
- The tools are: website, website admin, Xero, Stripe, MailCraft. Not Slack,
  not Gmail's web page.
- Xero and Stripe are tabs inside the program.
- MailCraft is integrated into the program (see 6.3 for what that means).
- AI agents are out of this build.
- The flow in section 7.
- Everything is planned before any building; building starts on the owner's
  laptop.

## 6. Design

Everything in section 6 to 10 that the owner did not state is the designer's
call and is marked "Call:".

### 6.1 Shape

Call: an Electron program written in TypeScript, with React for the hub's own
screens and a local SQLite file for its records. Reason: Electron is the
ordinary way to put real websites in tabs in a desktop window and it builds
for Windows and macOS from the same code.

Three parts, each usable and testable without the others:

- Engine. No windows. Reads the two kinds of email, talks to Xero and Stripe,
  keeps the record of every order and what was done for it. Every action is a
  plain function (`draftInvoice`, `sendPurchaseOrder`, …) with typed input and
  output.
- Shell. The window, the tab strip, and the embedded sites.
- Dashboard. The hub's own screens, drawn from the engine's records, with
  buttons that call the engine's actions.

Build order: the owner asked for the window with all the programs in it
first, so the shell was built first (done, see the README). The engine is
next, then the dashboard's order list.

### 6.2 Tabs

| Tab | What it is |
|---|---|
| Dashboard | The hub's own screens (6.5) |
| Website | slingin.com.au |
| Admin | slingin.com.au/admin |
| Xero | go.xero.com, the real site |
| Stripe | dashboard.stripe.com, the real site |
| Mail | Brings MailCraft to the front (6.3) |
| Claude | claude.ai, the real site |
| Gmail | mail.google.com, the real site (6.2.1) |
| Calendar | calendar.google.com, the real site (6.2.1) |
| Drive | drive.google.com, the real site (6.2.1) |

- Each site tab keeps its own sign-in between runs.
- All tabs stay loaded, so switching is instant and nothing is lost in a
  half-filled form. Every site tab is opened as the window is created, not
  when first chosen, and runs out of sight as if it were on show (background
  throttling off, so its timers run at full speed and the page is told it is
  visible): the owner asked for the tabs to be live while the hub is open,
  not only once clicked. The Mail tab is the exception: opening it starts
  MailCraft. A site page out of sight that closes itself is opened again out
  of sight (within the same three-in-ten-seconds limit as the tab on show).
- Call: a page out of sight cannot open a window, hand an address to the
  normal browser or leave its site, because nobody is looking at it and so
  nobody asked. A tab whose site sends it elsewhere before showing anything
  waits on an empty page; when the owner chooses it, its site is loaded
  again on show, and only then does the address go to the normal browser.
  The empty page is not kept in the history for Back.
- Links from the dashboard open the matching record inside the Xero or Stripe
  tab, not in an outside browser.
- A tab only ever shows its own site. A link to another site opens in the
  normal browser. A window a site opens (a report, a PDF, a preview it made
  itself) gets its own window, held to the same site and looking like the
  same ordinary browser. Only the site's own pages may open one: a frame from
  another site inside the page may not, nor may it put an empty page of its
  own into one that is already open, because a hub window has no address bar
  to show whose page it is. A new window that never showed anything (it only
  started a download, or led to another site, or was opened empty and then
  sent to another site with nothing written into it) is closed. At most
  eight such windows are open at once, across all tabs; the next address a
  page asks a window for goes to the normal browser instead (subject to the
  same limit as any address handed there), so nothing ever just fails to
  happen.
- The first nine tabs are chosen with ⌘1 to ⌘9. The tenth has no number:
  ⌘0 is Actual Size. With ten tabs the window is at least 1024 wide, the
  narrowest at which every tab's name and count still show in full.
- Sites may copy to the clipboard and go full screen. Every other permission
  (camera, microphone, location, notifications and the rest) is refused, both
  when a page asks and when it only looks to see what it may use.
- A page that cannot be loaded is replaced by the hub's own "could not be
  loaded" page. The failed address and that page count as one step for Back;
  Reload retries the failed address in place; and the page never carries an
  address too long for a page's own address to hold.
- A page whose process stops (a crash, or the computer running short of
  memory) is replaced by the same kind of page, saying "stopped working"
  with "Load it again". Call: a blank tab tells the owner nothing, and what
  was typed there is lost either way, so the page says so. A crashed page is
  not asked whether it may be closed, so it cannot hold up Quit.
- A page that closes itself (a script calling close, or a sign-out that ends
  that way) has its tab opened again on its first page. Call: a tab that
  stays blank until the hub is restarted is worse than starting the site
  again. At most three times in ten seconds, so a page that closes as soon
  as it loads cannot go round for ever.
- The five buttons beside the tabs are the only things the tab strip can ask
  for. Anything else it sends is ignored, not treated as one of them.
- Risk: sites can refuse sign-in from an embedded browser (Google sign-in
  can; see 6.2.1). The owner signs in to Stripe with a password. If Xero or
  Stripe refuses, that tab falls back to a button that opens the site in the
  normal browser. The builder checks both sign-ins early, before building on
  them.

#### 6.2.1 Google Workspace tabs (built, sign-in not yet tried by the owner)

The owner asked for Google Workspace in the hub, "everything for my business
in one spot". Call: three tabs, Gmail, Calendar and Drive, which share one
sign-in (one store, `persist:google`). Docs, Sheets and Slides open from
Drive in windows of their own.

- Where the tabs may go is a list of named places, never all of google.com:
  the three apps, docs.google.com, drive.usercontent.google.com (files
  fetched from Drive's preview), Google's sign-in pages and the places a
  sign-in passes through on its way back (accounts.youtube.com,
  accounts.google.com.au, myaccount.google.com, gds.google.com), and
  ogs.google.com (the account menu and the grid of apps). Reason: anyone can
  publish a page on sites.google.com or script.google.com, and a hub window
  has no address bar to show whose page it is. Everything else, including
  the links in emails, opens in the normal browser.
- Call: these tabs tell Google what the hub really is. Every other tab sends
  what Chrome itself sends, because some sites turn away anything that names
  itself as an embedded program. Google is the other way round: its rules
  forbid presenting another browser's name on its sign-in pages, and public
  reports from 2026 say a tidied, Chrome-looking name from an Electron
  program is refused ("Couldn't sign you in. This browser or app may not be
  secure") while Electron's own name is accepted. So the Google store keeps
  Electron's own words. A window a page opens takes the hub-wide words (the
  plain ones) whatever its store says, so for this store the words are also
  set on every request as it leaves. Inside such a window the page's own
  script still reads the plain words; only what is sent can be put right.
- Not done, on purpose: if Google refuses the honest name, the hub does not
  fall back to pretending to be Chrome. The answer is the button that opens
  the tab's site in the normal browser.
- With nobody signed in (and at times when a sign-in has run out), Google
  sends Gmail, Calendar and Drive to its sales pages on workspace.google.com,
  which is not one of the tab's places. Left alone, the tab would stay blank
  and the sales page would open in the normal browser. The tab is shown
  Google's sign-in page for that app instead, which leads back to the tab
  once signed in. At most three times in ten seconds for a tab; after that
  the address is treated like any other site's, so a sign-in page that
  itself led back to the sales pages cannot go round for ever.
- Will not work inside the hub, and why: Google Meet (camera and microphone
  are refused; a Meet link opens in the normal browser); Gmail's and
  Calendar's own notifications (refused, like every site's); Edit › Paste in
  the Docs menus (reading the clipboard is refused; ⌘V works); passkeys,
  Touch ID and security keys at sign-in (they need an app signed with an
  Apple developer certificate; "Try another way" leads to the password or
  the phone prompt).
- Not known until the owner signs in on their own Mac: whether Google
  accepts the sign-in at all; whether a 2-step prompt passes through a place
  that is not on the list (it would open in the normal browser and the tab
  would wait; the fix is to add that place); and whether a Gmail attachment
  downloads inside the tab (its address is on a googleusercontent.com host,
  which is deliberately not a place a page may be shown from). First things
  to try, in order: sign in to the business account in the Gmail tab; open
  the Calendar and Drive tabs and see they are signed in; open a document
  from Drive; download an attachment from an email; quit the hub, open it
  again and see the tabs are still signed in.

### 6.3 MailCraft

MailCraft is a native program that draws its own window; it cannot be placed
inside another program's tab, and its browser build cannot reach the Google
mailbox. Call: "integrated" means:

- The Mail tab starts MailCraft if it is not running (with its control port
  on) and brings its window forward. MailCraft is started once: asking again
  while it is still coming up (a second click, the watcher's own start)
  waits for the first, for up to twenty seconds, and does not start another.
- The hub starts MailCraft with the port in its assistant-only mode
  (`MAILCRAFT_CONTROL_AGENTS_ONLY=1`). Reading, showing an email, marking it
  read and bringing the window forward work as before, which is all the hub
  uses. Sending and deleting are put to the owner in MailCraft's window, and
  writing a file to a named path is refused. Call: the port's key sits in a
  file any program of the owner's can read, so the port should be able to do
  no more unasked than the hub needs.
- On every order in the dashboard, "Open email" shows the website's
  notification email in MailCraft, and "Reply to customer" starts a reply
  there.
- The engine does not read or send mail through MailCraft. It connects to the
  mailbox itself (6.4). Reason: most of MailCraft's commands act on the window
  the owner is looking at, and it is beta software that the automation should
  not depend on. Because both use the same mailbox, anything the engine sends
  appears in MailCraft's Sent folder.
- Notifications (6.6) are the exception: they read through MailCraft, using
  only its list commands that are documented to leave the window alone.
  Nothing is created or sent on the strength of them.

If MailCraft is not installed or its control port cannot be reached, the Mail
tab says so and the rest of the program works unchanged.

### 6.4 Connections

| To | For | Call: how |
|---|---|---|
| Mailbox | Read the two kinds of email from `orders@`; send the purchase order email to the supplier | The Google mailbox directly. Builder picks between Gmail's API with a Google sign-in private to the business's Workspace, or IMAP and SMTP with an app password, whichever the Workspace allows. |
| Xero | Find or create contacts; create invoices and purchase orders; read their status; send the invoice email; fetch the purchase order PDF | Xero's accounting API with a sign-in the owner approves once. |
| Stripe | Confirm a payment by its reference; list recent payments | A restricted, read-only Stripe key. The hub never moves money. |

- All keys and tokens are stored in the operating system's credential store,
  never in a file in the project and never in the repository.
- Each connection sits behind a small interface so it can be replaced by a
  fake in tests.
- The engine checks for new mail and payment changes every two minutes while
  the program is open, and immediately on opening. Mail and Stripe keep
  everything, so nothing is missed while the laptop is off; it is picked up
  on the next start.
- To verify at plan time, because these are from memory and decide details:
  that Xero's API can email a sales invoice; that it cannot email a purchase
  order (so the hub emails the PDF itself); the current options and cost for
  a single-business Xero connection; whether the business's Workspace permits
  app passwords.

### 6.5 Dashboard

One list of orders, newest first, filterable by status:

```
 Orders                                    [All] [Needs me] [Waiting] [Done]
 ─────────────────────────────────────────────────────────────────────────
 SL-1000  Jane Example        $110.00   Paid ✓  Invoice sent ✓  PO sent ✓
 Q-0007   Example Pty Ltd     (to price)        ● Needs you: check prices
 Q-0006   John Sample         $540.10   Awaiting payment (3 days)
 SL-0999  Sample Scaffolding  $774.00   ● Needs you: payment not found
```

Opening an order shows: the customer, the lines, each step with its time, the
buttons for the next step, links to the Xero invoice, the Xero purchase order,
the Stripe payment and the email, and the log of everything done for it.

"Needs me" is the view the owner works from. Anything the engine could not do
safely lands there with the reason in plain words.

A Settings screen holds: the three connections and their status, the
supplier's name and email addresses, the Xero accounts and tax settings to
use, and the auto-send switches (7.3).

### 6.6 Notifications (built)

What the owner asked for: a live number on the app's Dock icon that goes down
as items are opened, and notifications that show as banners and stay in
Notification Centre.

- **An item** is an unread email of one of four kinds: a quote request or a
  new order from the website's orders address (section 3), a payment notice
  from Stripe, or a delivery-failure notice from Xero. The sender and the
  subject line decide; other mail from those senders (Xero's copies of
  outgoing invoices, for example) is not an item. Call: unread means waiting;
  opened means read.
- **Where the hub looks.** MailCraft's control port, every 20 seconds: the
  folder list for the inbox's unread count, and a search of the inbox for
  unread mail from the orders address. Both are read-only and do not move the
  owner's window. Call: this needs no mailbox password in the hub and reuses
  the mail program the owner already signs in to. The cost is that nothing is
  seen while MailCraft is closed, so the hub starts MailCraft when the hub
  starts.
- **Counts.** Dock badge and Dashboard tab: all waiting items. Admin tab:
  quote requests and orders. Stripe tab: payment notices. Xero tab: delivery
  failures. Mail tab: unread mail in the inbox. Call: the Stripe and Xero
  counts come from the emails those services send, because that needs no
  connection to them. They are a stand-in until the engine is connected, and
  miss anything those services do not email about.
- **Unverified senders.** When MailCraft reports that an email failed its
  sender checks the item is still shown, marked "sender not verified", rather
  than hidden: a real order must never be dropped silently. The hub asks
  about each item once and remembers the answer, with one exception. On a
  Microsoft, Exchange or JMAP account MailCraft lists a new email before it
  has the email's headers, and until they arrive it has no failed check to
  report. So "nothing wrong" is only remembered when MailCraft's answer
  carries the mail server's own results; until then the item is asked about
  again at every look, and is marked as soon as a failed check shows up. (On
  an IMAP mailbox, Google Workspace included, the headers come first and one
  question is enough.) The notification that went out when the item was
  first seen is not sent a second time; the Dashboard row is what changes.
- **Counting down.** Pressing Open on an item shows its email in MailCraft,
  marks it read and takes it off the count at once. Reading the email in
  MailCraft takes it off at the next look. If MailCraft could not open the
  email, the item stays.
- **Opening an email where it can be seen.** MailCraft marks an email read
  as it is selected, whatever its window is showing: with the Calendar,
  People, Tasks or the File view in front the email used to be marked read
  and taken off the hub's list while the owner was shown a window without
  it. So Open first asks MailCraft what its window is showing, leaves the
  File view and puts Mail in front, and only then selects the email. Where
  the email could not be shown (a message is being written in the reading
  pane, the reading pane is switched off, a dialog or a question is open)
  nothing is selected, the email stays unread and waiting, and the Dashboard
  says what is in the way. This was tried against the real MailCraft on
  Linux by a reviewer, from each of those views.
- **Clearing.** A notification about an item is taken down when the item
  stops waiting, whether it was opened from the hub or read in MailCraft.
- **Announcing.** Each item is announced once. A few new items get one
  notification each; more than three at once, or whatever is already waiting
  when the hub starts, get a single summary. Opening an item clears its
  notification; when nothing is left waiting every notification is cleared.
- **When MailCraft cannot be reached** the last known list and counts stay on
  show and the Dashboard says it is not watching and why.
- **When MailCraft's list is not the whole inbox.** A list of a named folder
  is still drawn through the filter and the Gmail category chosen in
  MailCraft's window, and nothing in the answer says so: with "Flagged" on,
  every list comes back short or empty. The hub therefore checks, before and
  after each look, that the list of unread mail holds as many emails as the
  inbox says are unread. If it holds fewer on two askings running, the look
  is thrown away, the last known list stays on show, and the Dashboard says
  MailCraft is showing only part of the inbox. Call: saying "cannot see" is
  right; showing "nothing waiting" while orders wait is not. MailCraft's
  total counts a conversation as one email while "Show as Conversations" is
  on, so when that total is short the hub counts the emails in the list
  itself (each one inside a conversation or a folded group) before deciding.
  Lists are asked for at MailCraft's most, 10,000 rows; a sender with more
  unread mail than that is reported, not cut off. If the inbox has more
  unread rows than one list carries, they cannot be counted and the hub
  takes nothing to be missing.
- **Mail made to be awkward.** Anyone can send an email with any subject and
  any sender line, and the hub reads them while it is doing everything else.
  A subject with a few thousand spaces in a row used to hold the hub's
  window frozen for seconds at every look, and a sender line of tens of
  thousands of @ signs did the same. So a subject is read with each run of
  spaces taken as one space, and a sender line longer than 1,000 characters
  is not taken for a sender the hub knows. The hub also stops reading from
  MailCraft's port once 64 MB has come over one connection: whatever is
  listening there is read before it has proved it is MailCraft, so there has
  to be an end to it.

Limits, stated to the owner:

- Notifications arrive only while the hub is running (its window may be
  closed). Push while the hub is quit would need a server and an Apple
  developer account, and is not built.
- macOS delivers notifications only from a signed app. The build signs the
  app without a certificate ("ad-hoc"). Whether macOS accepts that for
  notifications and the Dock badge has not been tried by a person on a Mac;
  if it does not, an Apple developer certificate is the fix.
- A sender address can be forged, so an email is enough to announce an item
  but not to act on one. When the engine automates anything from an order
  email it must first confirm the order by its Stripe payment reference
  (7.1) and should check the email's authentication results.

The pieces (classifying an email, tracking what is waiting, deciding what to
announce) take plain data in and give plain data out, so Stripe and Xero
events from the engine can feed the same counts later.

### 6.7 Engine rules and the test order (built, practice connections only)

`src/engine/` holds the part of section 7 that needs no account: the sums, the
documents, the emails and the rules, behind three small interfaces.

- **Books** (Xero later): save a quote, invoice or purchase order and get its
  number back. **Payments** (Stripe later): find the payment made against an
  invoice. **Mail**: send one email.
- **Documents.** The quote and invoice use the website's prices, GST
  included, with delivery as its own line. The purchase order uses the
  supplier's prices before GST, adds GST on top, and is addressed to the
  supplier for delivery to the customer. Money is whole cents throughout.
- **Rules, each with a test.** An order is checked when it is taken on (whole
  quantities of one or more, prices in whole cents, totals small enough to
  add up exactly) and copied, so what is invoiced and what is ordered are the
  same order. An order does one step at
  a time: a second request while one is under way is refused, so a double
  click cannot make two documents. A document is made once. Payment is only
  looked for after the invoice has gone out. A payment counts only when it
  was made against this invoice, has gone through and equals the invoice
  total. No purchase order is made or sent before that. If the books fail, no
  email goes out; if only the email fails, the document is kept and the email
  alone is sent again. An email quotes only figures from its own document.
  A payment whose amount is not whole cents is refused as a mismatch.
- **The test order** runs a made-up order through those steps with practice
  connections that only remember what they were asked to do, tries to break
  each rule on the way, and shows the documents and emails on the Dashboard.
  Its last check works each document out again from the order (lines, sums
  and GST) rather than trusting the document, so a purchase order that had
  picked up a customer price would fail it.
  It then raises three practice items so the badges and notifications can be
  seen working. Practice documents are numbered `TEST-…`.

Not built: the real Books, Payments and Mail connections, keeping an order's
progress between runs, and the supplier's price list (7.6). The rule "never
twice" (7.4) currently holds within one run only; it must be backed by stored
state and Xero/Stripe references before anything real is sent.

## 7. The flow

### 7.1 Pay-now order

1. A `NEW ORDER SL-…` email arrives. The engine reads it into an order record.
2. It looks up the Stripe reference. The payment must have succeeded and its
   amount must equal the order total. If not, the order goes to "Needs me"
   and nothing is created.
3. It finds the customer in Xero by email address, or creates them.
4. It creates the Xero invoice from section 1 of the email (prices include
   GST), with the SL number as the reference, and records the payment against
   it so the customer's copy shows nothing owing.
5. It creates the Xero purchase order to the supplier from section 2 of the
   email (costs exclude GST), with the SL number as the reference and the
   customer's address as the delivery address.
6. It sends the invoice to the customer through Xero and emails the purchase
   order PDF to the supplier.

Steps 3 to 6 follow one another immediately, which is what "simultaneously"
means here.

Call, freight: the invoice carries the shipping line exactly as the email
gives it. The purchase order carries the customer's delivery address and the
shipping method as a delivery instruction, and no freight cost line.

Call, codes: in the website's emails the supplier's SKUs and Slingin's own
codes are the same codes (the catalogue was imported from the supplier), so
one code identifies a product everywhere. If a paid-order email ever shows a
different code in its two sections, each document uses the code from its own
section.

### 7.2 Quote request

1. A `Quote request: …` email arrives. The engine reads it into an order
   record numbered `Q-nnnn`.
2. It finds or creates the customer in Xero and creates a draft invoice with
   one line per item. Each line's price is the website's current price for
   that code, read from the product's public page at that moment. A code the
   website does not show a price for is left without a price and flagged.
3. The order sits in "Needs me: check prices". The owner fixes prices in the
   Xero tab if needed and adds the delivery address in the dashboard (the
   quote email has none), then clicks Approve and send. The invoice goes to
   the customer through Xero with its pay-online link.
4. The engine watches the invoice. It is paid when Xero shows it paid, which
   covers both card payment through Stripe and bank transfer. Where the
   payment came through Stripe, the Stripe payment is linked on the order.
5. On payment: the paid invoice is sent to the customer again as their
   receipt, and the purchase order is created and emailed to the supplier,
   with costs from the hub's supplier cost list (7.6).
6. If any line has no supplier cost, or there is no delivery address, the
   purchase order waits in "Needs me" instead, and the owner types the
   missing cost on the order.

Call: the hub creates a Xero invoice, not a Xero quote, at step 2. Reason:
the owner described sending the customer a payment request straight away.

Calls for the rest of the quote path:

- The invoice is due 7 days after it is sent (changeable in Settings).
- The purchase order is built from the invoice as it stands in Xero when it
  is paid, not from the original request, so lines and quantities the owner
  changed are respected. Each line carries the product code, which is also
  the supplier's code.
- Freight on a quote is added by the owner as a line while checking prices.
- An order can be cancelled from the dashboard at any point before payment.
  That voids the invoice in Xero (or deletes it if still a draft) and marks
  the order Cancelled. Nothing expires on its own; quotes awaiting payment
  for more than 14 days are shown in "Needs me" so the owner can chase or
  cancel them.

Call: neither path depends on Xero's item list. Invoice and purchase order
lines carry the product code, description, quantity and price themselves.
Reason: the website, not Xero, holds the catalogue.

### 7.6 Supplier cost list

Quote requests carry no costs, so the hub keeps its own list of supplier cost
by product code, stored locally and never in the repository. It is filled
from:

- every paid-order email, which states the cost of each item on it;
- a price file the owner loads in Settings (the supplier's price list, or an
  export from the website admin), replacing or adding to what is there;
- a cost the owner types on an order when one is missing.

Each cost remembers where it came from and when. A cost older than a period
set in Settings (default 90 days) is still used but shown as "check" on the
order before its purchase order is sent.

### 7.3 Holding and auto-sending

Call: every send to a customer or the supplier has a switch in Settings,
"send automatically" or "hold for my click", one per path. The pay-now path
starts on "hold" so the owner sees the first few go through with one click
each, then turns it to automatic. The quote path always holds at Approve and
send; its supplier purchase order after payment follows the switch.

- On "hold", the invoice and purchase order are created in Xero as drafts and
  nothing is approved, recorded as paid, or sent. The owner can correct either
  document in the Xero tab. The click approves and sends whatever Xero holds
  at that moment.
- On "send automatically", the customer invoice goes at once, and the
  supplier purchase order waits 10 minutes with a visible countdown and a
  Stop button on the order. Reason: the owner asked for pay-now to be
  automatic, and the delivery address on that path is the one the customer
  typed at checkout, but a purchase order commits money, so there is always a
  moment to stop one.

### 7.4 Never twice

- Every order is keyed by its SL number or, for quotes, the email's own
  message id. A second email for the same key changes nothing.
- Each step is written to the local record before and after it runs. On
  restart, a step that was started and not finished is checked against Xero
  (by reference) before anything is created again.
- Before creating an invoice or purchase order the engine searches Xero for
  one with the same reference and adopts it if found.
- Emails already in the mailbox when the hub is first set up are listed as
  "earlier" and are not acted on unless the owner picks them.

### 7.5 When something is wrong

An email that does not parse, a payment that does not match, a product code
Xero does not know, a connection that has expired, a send that fails: each
puts the order in "Needs me" with the reason, stops that order's later steps,
and leaves every other order running. Nothing is retried in a way that could
send twice. The log keeps the detail.

## 8. Testing

- The engine is built test-first against fakes of the three connections,
  using invented emails in the two formats above.
- The parsers are tested against the full range of real formats the builder
  can get from the owner (more than one item, shipping charged, a message
  given, business name in the customer line), with the personal details
  replaced before any sample is saved in the repository.
- Before touching the real books, the whole flow is run against Xero's demo
  company and Stripe's test mode.
- The first real orders run on "hold for my click".

Done so far (2026-12-10):

- The rules in 6.7 and the notification pieces in 6.6 have unit tests, all on
  invented data.
- The built hub was run on Linux against MailCraft's sample mailbox with
  made-up emails of each kind. The Admin, Stripe, Xero, Dashboard and Mail
  counts went up and down as expected, and the practice test order passed
  every step.
- One test quote request was sent through the live website's own form with
  obviously made-up details. Its email reached the business mailbox within
  seconds, from the orders address, with the subject format in section 3, and
  the hub's classifier recognised it.
- Quitting and closing: every open tab and pop-up window is first asked,
  without being closed, whether it has unsaved changes. The owner is then
  asked about each one that has ("Leave Xero?"), the one on show first.
  "Stay" calls the whole thing off with every tab and window exactly as it
  was; only when all have been answered is anything closed. A page that
  cannot answer within five seconds is asked about by name ("Xero is not
  answering") instead of being closed behind the owner's back, and the
  owner's "Close it anyway" lets the quit go through, so a stuck page cannot
  keep the hub open. Only the page itself can be "not answering". Every
  frame inside it is asked too, because a form in a frame can hold the
  unsaved changes, but a frame that says nothing is waited for one second
  after the page has answered and no longer; it still has its say when the
  page really closes. (Found on GitHub's Apple-silicon Mac: the installed
  hub, asked to quit with Claude's sign-in page open, asked "Claude is not
  answering" because something inside that page never replied, and nobody
  was there to answer.) And only a page the owner has typed or clicked in
  since it loaded is asked at all: the hub notes clicks, taps and keys per
  page, and forgets them when the page loads afresh. A page nobody has
  touched is not asked beforehand, and if it objects as it closes it is not
  listened to, which is the rule browsers use, and when the hub closes it,
  it is closed outright rather than waited for. Two refinements (from the
  review of 0.2.0): clicks and keys that go into a frame from another site
  (a card or enquiry form) are not reported to the hub as the page's, so for
  a page nobody has touched each such frame is asked whether the owner used
  it (the browser's own record, "sticky activation") and has unsaved changes;
  and outside a close, an objection from a page holding such a frame is
  listened to. And keys that change nothing by themselves (a lone ⌘, Ctrl,
  Shift, Option or Escape) and shortcuts with ⌘ or Ctrl held do not count as
  typing, apart from paste, cut, undo, redo and delete; the hub's own
  shortcuts reach the page on show before its menu acts on them. (Found the same way, one run
  later: with the frames no longer counted, the same Mac's hub asked "Stripe
  is not answering" about a sign-in page nobody had touched. Pages that are
  out of sight can be slow to answer there, and before this change the hub
  asked every open page.) Off the Mac, the window's close button asks pop-up
  windows too.
- The built hub is driven through its scenarios by `npm run test:app` (115 at
  the last count, with the Google tabs and live tabs), on
  Linux and on a Mac (one runs only on a Mac, two only off it): the window
  and tab strip at every width, the waiting list and counts against a
  stand-in for MailCraft, the
  test order, the site tabs (links, pop-up windows, permissions, failed and
  crashed pages, pages that close themselves, Back and Reload), the Mail
  tab, and closing and quitting. The site pages are made up and served
  from inside the test, so no real site, mailbox or sign-in is involved.
  These tests found two faults the unit tests could not (tabs covering the
  Back button on a narrower window, and sites being told they might use
  things they had never asked for), both fixed.
- The rules were also broken on purpose by a script, one small change at a
  time (a comparison turned round, an "and" made an "or", a number moved by
  one): 515 changes across the engine, the mail reading and counting, and
  the navigation, window and error-page rules. The first such run found 92
  changes no unit test noticed, and tests were added for every one that
  changes what the owner would see. Now a unit test notices 477. The 38 left
  are the made-up details of the practice order, sizes and colours of the
  error page, three time limits, changes that make no difference to the
  result, and the lines that run inside a web page to ask it about unsaved
  work, which the app scenarios cover instead.
- Reading the mailbox was also tried against the real MailCraft program,
  shut off from the network, with its sample mailbox and made-up emails:
  the plain view, each filter, conversations, every sort order, folded
  groups, 210 notices from one sender and 1,010 unread emails. That is where
  the filter fault was seen and its fix checked, and where the first fix was
  found to refuse wrongly with "Show as Conversations" on. The Gmail
  Categories layout was read from MailCraft's source, not tried against a
  Gmail account. With MailCraft's assistant-only mode on, the hub's looks,
  Open and bringing the window forward work unchanged and raise no question.
- The unit tests run 99% of the lines and 94% of the branches of the rule
  files (the engine, the notification pieces, the MailCraft, navigation,
  window and error-page rules). The window code in `main.ts` and the hub's
  own pages are not unit tested; the app scenarios drive those.
- The engine was also run once on a real catalogue item at its real website
  price and supplier cost, outside the repository, still with the practice
  connections. Every step passed, and it showed a wording fault on invoices
  under ten dollars, since fixed.
- On a Mac: every push to the working branch runs on GitHub's own Macs
  (`.github/workflows/mac-app.yml`). The type check, the unit tests and the
  app scenarios run on macOS 26 on Apple silicon, where they pass, the
  Mac-only scenario included (the close button hides the window and the hub
  keeps running). The install file is then built there: one `.dmg` holding
  one app for Apple silicon and Intel, signed without a certificate. The
  file is opened, the app is copied out, its name, signature and both halves
  are checked, and it is started with an empty profile
  (`scripts/check-mac-app.sh`). The check then reads the app's window from
  the inside (`scripts/look-at-hub.mjs`): the names on the tab strip and the
  programs listed on the Dashboard, which only the app's own scripts draw,
  so a blank window does not pass. (Three more tests in `npm run test:app`
  hold that check to its word: they point it at the built hub, at a hub
  whose tab strip is broken, and at nothing.) The app is then used through
  that same window (`scripts/try-hub.mjs`), since no person is at these
  Macs: "Run a test order" is pressed and its result read, the three
  practice items and the count on the Dashboard tab are checked, each item
  is marked as opened until the list and the count are back to nothing, and
  every tab but Mail is pressed and must come to rest on a loaded page.
  Pressing a tab loads that site's first page from the internet with an
  empty profile, so nothing is signed in to. A site that cannot be loaded
  is reported without failing the build, unless no site loads at all; a
  tab that stays blank fails it, because that is what a first page thrown
  out to the normal browser looks like. Mail is not pressed, because that
  starts MailCraft. (Seven more tests in `npm run test:app` hold this check
  to its word, with made-up sites: all well, one site down, every site
  down, a first page that leads off to another site, nothing on the
  port, a page that is slow to answer, and that the question it times is
  the hub's own.) Last, each page is asked what the hub asks a used page before
  quitting, and how long its answer took is printed, with a plain sum beside
  it for comparison. Nothing fails on this: the hub no longer asks pages
  nobody has typed in, so this is the one place a page that is slow to
  answer on a real Mac can be seen. The app is then asked to quit the way
  Quit in the Dock asks, and given twenty seconds. The hub notes each question it asks the owner on
  its error output, so if it is still there the check can say why: a hub
  waiting for an answer nobody is there to give is shown as a warning with
  the question, and one that had asked nothing fails the build. The same
  file is then checked
  the same way on an Intel Mac. Only when all of that has passed is it
  posted on the Releases page, once for each version number
  (`scripts/publish-mac-app.sh`). The copy that is started never came
  through a browser, so it does not carry the mark macOS puts on downloads:
  the first-open block is not part of what this checks.
- Not done on a Mac, because it needs a person at one: the first-time steps
  for a downloaded copy (macOS blocks an app with no Apple developer
  certificate until the owner allows it), notification banners and the Dock
  badge, the Keychain question, real sign-ins, and MailCraft itself. Also
  not done: anything against Xero or Stripe
  themselves, which needs connections only the owner can grant.

## 9. Kept ready for later

AI agents are out of this build. Two cheap things keep the door open and are
worth doing anyway: every action is a plain function that a button calls, so
something else can call it later; and every action is logged with who asked
for it. Nothing else is built for agents now.

Moving the engine to an always-on host is also later work; keeping the engine
free of window code is what makes that possible.

## 10. Open items

For the owner (none of these block planning the engine):

1. Answered: the laptop is a Mac. The program is built and packaged for
   macOS; keys and tokens will go in the macOS Keychain.
2. How Stripe payments reach Xero today: whether Stripe is connected to Xero
   (a pay-online button on invoices, a Stripe feed) or payments are entered by
   hand. Until this is answered the hub does not record payments in Xero
   itself (7.1 step 4 is skipped and the invoice is left for the existing
   process), because recording them twice would corrupt the books. It also
   decides whether quote invoices carry a pay-online link. With that answer:
   which Xero account card payments are recorded against, and the sales and
   purchases accounts and GST settings to use. The bookkeeper may need to
   answer this.
3. Where a full list of supplier costs can come from: the supplier's price
   file, an export from the website admin, or the website's builder adding
   costs to the quote email as the order email already has. Without one, the
   cost list fills only from paid orders and typing. The file's layout is
   needed before the importer can be planned; the rest of the engine is not
   blocked. Found since: the website admin exports its catalogue as a
   spreadsheet with, for each product, the supplier's code, the price
   including GST and the cost before GST. The owner still has to confirm that
   this export is the list to import, and how often it changes.
4. The supplier email addresses purchase orders go to and who is copied.
5. Whether some orders are collected from the supplier instead of delivered,
   and how that should appear on the purchase order.

Left to the builder: project layout, libraries beyond those named, the
sign-in method for the mailbox, the names of screens and functions, the exact
polling interval, and how tabs are implemented inside Electron.
