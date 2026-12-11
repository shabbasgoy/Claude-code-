## Install on a Mac

One file for both kinds of Mac, Apple silicon and Intel.

1. Download **Slingin-Equipment-HUB-mac.dmg** from the files below.
2. Open the downloaded file. A window opens showing the app and an
   Applications folder.
3. Drag **Slingin Equipment HUB** onto **Applications**.
4. Open **Slingin Equipment HUB** from Applications.

### The first time you open it

The app is not yet signed with an Apple developer certificate, so macOS stops
it the first time and says it could not check it. To let it through (once
for each version you download):

1. Press **Done** on that message, not Move to Trash or Move to Bin. On
   macOS 13 or 14 the button is **Cancel**.
2. Open **System Settings › Privacy & Security** and scroll down to Security.
3. Next to "Slingin Equipment HUB was blocked", press **Open Anyway**, then
   **Open Anyway** again (on macOS 13 or 14, **Open**), and enter your Mac
   password if asked.

After that it opens normally.

If there is no **Open Anyway** button, open the app once more, press **Done**
and look again: the button only stays for about an hour after a try. If it is
still missing, or macOS says the app is damaged, open Terminal (press ⌘ and
Space, type Terminal, press Return), paste this line, press Return, then open
the app again:

```
xattr -dr com.apple.quarantine "/Applications/Slingin Equipment HUB.app"
```

That removes the mark macOS puts on anything downloaded. Do it only for a
copy you downloaded from this page.

If macOS asks whether Slingin Equipment HUB may use your keychain, enter your
Mac password and choose **Always Allow**. That is the app storing its sign-ins
safely. It may ask again after each new version, for the same reason as above.

### Getting a newer version

The app does not update itself. When a newer version is posted here, quit the
app (⌘Q; closing its window only hides it), download the new file and drag the
app onto Applications again, choosing **Replace**. macOS stops each new
version the first time, so the steps above are needed again. Your sign-ins
stay. **Slingin Equipment HUB › About Slingin Equipment HUB** in the menu bar
shows which version you have.

### What else you need

- **MailCraft**, for the Mail tab, the list of waiting items and the
  notifications. See
  [MailCraft](https://github.com/shabbasgoy/Claude-code-#mailcraft) on the
  repository's front page.
- Your own sign-ins for Xero, Stripe, Claude and Google (one Google sign-in
  covers the Gmail, Calendar and Drive tabs). Each asks once and remembers.
  Sign in to the business Google account first. If Google says "This browser
  or app may not be secure", use the button at the top right of the tab to
  open it in your normal browser instead; see
  [Gmail, Calendar and Drive](https://github.com/shabbasgoy/Claude-code-#gmail-calendar-and-drive).

### How this file was made

It was built automatically on one of GitHub's Macs from the code in this
repository. The tests were run there first. Then the install file was opened,
the app was copied out of it and started, on an Apple silicon Mac and on an
Intel Mac. On both, the names along the top of its window and the list on its
Dashboard were read back, to be sure the window was not blank. The app was
then used the way you would use it the first time: a test order was run from
the Dashboard, its three practice items were marked as opened, and every tab
except Mail was pressed to see that its site came up. (Mail was left alone
because pressing it starts MailCraft.) Nothing was signed in to. It was posted
here only after all of that passed.

The first-time steps above have not been tried yet, by the automatic build or
by a person: the build starts a copy that was never downloaded, so macOS does
not stop it there. They shrink to one press of **Open** once the app is signed
with an Apple developer certificate and checked by Apple.
