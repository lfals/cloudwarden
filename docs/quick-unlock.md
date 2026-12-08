# Quick unlock (passkey)

Reopens a locked vault with Touch ID, Windows Hello or a security key instead of the master password. The security decision and its limits are in
[`security-review.md`](security-review.md).

## When the option appears

All of these are required; otherwise "Enable quick unlock" is not shown in the **Options** menu:

- a secure context (HTTPS, or `localhost`), with Nextcloud reached by host name (WebAuthn does not accept an IP address);
- a browser whose `PublicKeyCredential.getClientCapabilities()` reports `extension:prf`;
- IndexedDB.

The browser can support PRF while a particular authenticator does not: in that case enabling fails with a message and nothing is stored.

## Using it

1. Unlock with the master password, open **Options** (bottom of the sidebar), choose **Enable quick unlock**, confirm the master password and create the passkey. The device may ask twice.
2. After locking, choose **Unlock with passkey**.
3. **Disable quick unlock** deletes the record in this browser.

The record is tied to the Nextcloud host name: changing it makes the passkey unusable. It stops working, and is deleted on the next attempt, when the
refresh token is rejected (quick unlock not used for 30 days, even if the master password was used in between; master password changed; or sessions
deauthorized). Sign in with the master password and enable it again.

## Manual test

The automated tests use a mocked authenticator (Vitest) and the Chromium virtual authenticator (Playwright). Real authenticators have to be checked by
hand, on a Nextcloud served over HTTPS or on `localhost`.

| # | Step | Expected |
|---|---|---|
| 1 | Unlock with the master password | "Enable quick unlock" is in the Options menu |
| 2 | Enable with a wrong master password | Error; no passkey prompt |
| 3 | Enable with the right master password and create the passkey | The system prompt asks for biometrics or PIN; the menu now says "Disable quick unlock" |
| 4 | Lock, then "Unlock with passkey" | All items, folders and collections are back, without the master password |
| 5 | Reload the page and unlock with the passkey | Same as 4 |
| 6 | Lock, start the passkey unlock and cancel the system prompt | Vault stays locked with a message; the button is still there |
| 7 | Disable, then lock | Only the master password form is shown |
| 8 | Enable, change the master password in Vaultwarden, then use the passkey | "Quick unlock expired"; the button disappears |

| Browser and authenticator | Date | Result |
|---|---|---|
| Safari, Touch ID | | **not run yet** |
| Chrome, platform passkey or security key | | **not run yet** |
