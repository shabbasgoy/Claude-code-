## Install on a Mac

Works on any Mac with macOS 12 or newer, Apple silicon or Intel.

1. Download **Slingin-Equipment-HUB-mac.dmg** from the files below.
2. Open the downloaded file. A window opens showing the app and an
   Applications folder.
3. Drag **Slingin Equipment HUB** onto **Applications**.
4. Open **Slingin Equipment HUB** from Applications.

### The first time you open it

The app is not yet signed with an Apple developer certificate, so macOS stops
it the first time and says it could not check it. To let it through, once:

1. Press **Done** on that message (not Move to Trash).
2. Open **System Settings › Privacy & Security** and scroll down to Security.
3. Next to "Slingin Equipment HUB was blocked", press **Open Anyway**, then
   **Open Anyway** again, and enter your Mac password if asked.

After that it opens normally.

If macOS asks whether Slingin Equipment HUB may use your keychain, enter your
Mac password and choose **Always Allow**. That is the app storing its sign-ins
safely. It asks again after each new version, for the same reason as above.

### What else you need

- **MailCraft**, for the Mail tab, the list of waiting items and the
  notifications. See the MailCraft section of the README.
- Your own sign-ins for Xero, Stripe and Claude. Each tab asks once and
  remembers.

### How this file was made

It was built and checked automatically on one of GitHub's Macs from the code
in this repository: the tests were run there, then the app was taken out of
the install file and started, on both its Apple silicon and Intel parts.
