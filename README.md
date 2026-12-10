# Slingin Hub

One desktop window for running Slingin orders: the website, the website admin,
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

## Run it on your laptop

You need [Node.js](https://nodejs.org) 22 or newer.

```
git clone https://github.com/shabbasgoy/Claude-code-.git slingin-hub
cd slingin-hub
git checkout claude/wonderful-wozniak-8ubtv5
npm install
npm start
```

To make an installer for the computer you are on (output goes to `release/`):

```
npm run package
```

## MailCraft

Install MailCraft from the Releases page of
[github.com/UCSLabs/mailcraft](https://github.com/UCSLabs/mailcraft). The Mail
tab looks for it in the usual place for your system. If yours is somewhere
else, set `SLINGIN_HUB_MAILCRAFT` to the full path of the MailCraft program
before starting the hub.

The hub starts MailCraft with its control port on (port 7991, or
`SLINGIN_HUB_MAILCRAFT_PORT`). If MailCraft was already started some other way,
without that port, the hub cannot bring it forward and will start it again;
close MailCraft first and open it from the Mail tab.

## Signing in

Sign in to Xero and Stripe with an email address and password. "Sign in with
Google" inside a tab opens in your normal browser instead and will not sign
the tab in, because Google does not allow sign-in from inside other programs.

## Keyboard

| Keys | Does |
|---|---|
| Ctrl/Cmd + 1 to 6 | Switch tab |
| Alt + Left / Right (Cmd + [ / ] on Mac) | Back / forward |
| Ctrl/Cmd + R | Reload the tab |
| Ctrl/Cmd + Shift + H | Back to the tab's first page |
| Ctrl/Cmd + = / - / 0 | Zoom |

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

This repository is public. Never commit customer data, prices, keys or tokens.
