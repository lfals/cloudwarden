# Quick unlock (passkey)

Reopens a locked vault with Touch ID, Windows Hello or a security key instead of the master password. The security decision and its limits are in
[`security-review.md`](security-review.md).

## When the option appears

All of these are required; otherwise **Options → Settings** says quick unlock is not available:

- a secure context (HTTPS, or `localhost`), with Nextcloud reached by host name (WebAuthn does not accept an IP address);
- a browser with `PublicKeyCredential.getClientCapabilities()` that does not report `extension:prf` as `false` (Safari omits the key but supports PRF);
- IndexedDB.

The browser can support PRF while a particular authenticator does not: in that case enabling fails with a message and nothing is stored.

## Turning it off for everyone

**Administration settings → Cloudwarden → Allow quick unlock** (on by default; asks for the admin password). When off, the lock screen offers only the
master password or single sign-on, the vault settings say the administrator turned it off, and each browser that opens the app meanwhile erases its
quick unlock records, for good. A browser that did not open the app while it was off keeps its record and can use it again once it is back on. The passkeys themselves stay in the password manager. A tab that was already
open follows the change only after a reload, and could still finish an activation until then (erased on the next load while off). The check runs in
the browser: it is a policy for the app, not a server-side control.

The same from the command line: `occ config:app:set cloudwarden quick_unlock --value=false --type=boolean`.

## Using it

1. Unlock with the master password, open **Options** (bottom of the sidebar), choose **Settings**, then **Enable quick unlock**, confirm the master
   password and create the passkey. The device may ask twice.
2. After locking (button or inactivity), choose the quick unlock button (see [Button name](#button-name)), or **Unlock with master password** to open the password form (the
   passkey button then moves below it). Items that ask for the master password again still do.
3. **Settings** shows the status and the activation date. **Disable quick unlock** asks for confirmation and deletes the record in this browser.

Optionally, **Settings** can try quick unlock automatically (off by default). It tries once when the app is opened, only if the tab is visible and
nothing was typed. It does not try after a lock: a prompt right after "Lock", or on an idle screen with nobody in front of it, would get in the way.
Some browsers only show a passkey prompt after a click; there the screen shows the "passkey not used" message and the button remains.

## Button name

The lock screen names the method only when the browser says where the passkey was saved, which is read once, when it is created.

| Passkey saved in | Button |
|---|---|
| Apple Passwords (or the Chrome profile) on a Mac | Unlock with Touch ID |
| Apple Passwords on an iPhone or iPad | Unlock with Face ID or Touch ID |
| Windows Hello | Unlock with Windows Hello |
| USB, NFC or Bluetooth security key | Unlock with security key |
| Another password manager, a phone via QR code, or not reported | Unlock with passkey |

The browser does not say whether the device has a fingerprint or face sensor. A Mac without Touch ID (or a closed MacBook) still shows "Unlock with
Touch ID" and macOS asks for the login password instead; an iPhone with biometrics off asks for its passcode.

## When the record is deleted

The lock screen then says "Quick unlock disabled; use your master password". Sign in with the master password and enable it again.

- The server rejects the refresh token: quick unlock not used for 30 days (even if the master password was used in between), master password changed
  or sessions deauthorized.
- The record cannot be opened: unknown format, or AES-GCM refuses it.
- The stored user key no longer opens the account's private key.

Cancelling the prompt, network errors and rate limiting keep the record. Disabling in one tab also stops other open tabs from using it.

**Single sign-on caveat:** Vaultwarden 1.37.5 answers `invalid_grant` to a refresh when the identity provider is temporarily unreachable, the same
response as for a revoked token ([dani-garcia/vaultwarden#7775](https://github.com/dani-garcia/vaultwarden/issues/7775)). The app cannot tell them
apart and deletes the record; sign in again and re-enable it.

**A passkey removed from the authenticator is not detected.** WebAuthn reports it with the same `NotAllowedError` as a cancelled prompt, on purpose,
so deleting on that error would also delete the record whenever someone cancels. The message on the lock screen tells the person to disable quick
unlock in the settings (after signing in with the master password).

The record is tied to the Nextcloud host name: changing it makes the passkey unusable.

## Manual test

The automated tests use a mocked authenticator (Vitest) and the Chromium virtual authenticator (Playwright). Real authenticators have to be checked by
hand, on a Nextcloud served over HTTPS or on `localhost`.

| # | Step | Expected |
|---|---|---|
| 1 | Unlock with the master password, open Options → Settings | Quick unlock is disabled and can be enabled |
| 2 | Enable with a wrong master password | Error; no passkey prompt |
| 3 | Enable with the right master password and create the passkey | The system prompt asks for biometrics or PIN; Settings shows the activation date |
| 4 | Lock, then the quick unlock button, which names the method used | All items, folders and collections are back, without the master password |
| 5 | Reload the page and unlock with the passkey | Same as 4 |
| 6 | Lock, start the passkey unlock and cancel the system prompt | Vault stays locked with a neutral message; the buttons and anything already typed are still there |
| 7 | Disable in Settings (confirm), then lock | Only the master password form is shown |
| 8 | Enable, change the master password in Vaultwarden, then use the passkey | "Quick unlock disabled; use your master password"; the button disappears |
| 9 | Turn on the automatic attempt, then reload the page | One prompt; cancelling it shows the neutral message and does not ask again |
| 10 | Delete the passkey in the system settings, then use the button | Neutral message; the record stays until disabled in Settings |

| Browser and authenticator | Date | Result |
|---|---|---|
| Safari 26.5 on a Mac, passkey saved in Apple Passwords | 2026-12-11 | Button shows "Unlock with Touch ID" |
| Chrome, platform passkey or security key | | **not run yet** |
