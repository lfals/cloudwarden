<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Deployment (Nextcloud 33–35)

> **Warning:** Cloudwarden is an open source project and has **not had an external security audit**. The cryptography happens in the browser, but whoever controls Nextcloud controls the JavaScript that runs it (see "Threat model"). Back up your vault and use it at your own risk.

## Requirements
- Nextcloud 33–35, PHP 8.3+.
- A Vaultwarden reachable **over HTTPS** from the Nextcloud server (personal V1 account, PBKDF2 or Argon2id KDF; two-step login with an authenticator app or e-mail, the latter only if Vaultwarden has SMTP).
- A browser with WebCrypto and Web Workers; Nextcloud must be served over HTTPS (or `localhost`) for WebCrypto to exist.

## Install
```bash
bash scripts/package.sh                    # creates build/cloudwarden-<version>.tar.gz (without macOS metadata)
tar -xzf build/cloudwarden-*.tar.gz -C /path/to/nextcloud/custom_apps/
docker compose exec -u www-data nextcloud php occ app:enable cloudwarden
```
The package **must** include `assets/argon2.worker-*.js` (the script checks this).

## Configure
1. *Administration → Cloudwarden*: enter the HTTPS URL of your Vaultwarden (e.g. `https://vault.example.ts.net`). The URL is only accepted if it is HTTPS (HTTP only with `debug` on, for development).
2. There is no need to enable `allow_local_remote_servers` globally: the app proxy uses an exception in its own HTTP client only, and only for the URL set by the administrator.

## MagicDNS / Tailscale inside the container
The Nextcloud container often cannot resolve `*.ts.net`. Test and fix it:
```bash
docker compose exec nextcloud getent hosts vault.example.ts.net
```
If there is no answer, add to the Nextcloud service in Compose: `dns: [100.100.100.100]` or `extra_hosts: ["vault.example.ts.net:100.x.y.z"]`. Vaultwarden needs a certificate the container trusts (`tailscale serve` already provides one).

## Vaultwarden headers
Vaultwarden does not need CORS: the browser only talks to Nextcloud (same origin), and the app proxy talks to Vaultwarden. The app sends `Bitwarden-Client-Version`; for V2 accounts the server requires ≥ 2026.10.1 (V2 accounts are not supported yet: the app refuses them with a message).

## Back up before writing
The app **creates and edits** items. Before the first write, make an encrypted export in the web vault (*Tools → Export → .json (encrypted)*) and **test the restore** on a test instance. The "account restricted" export depends on the original key; use the password protected version if you want independence.

**Server backup (proven restore).** What protects the vault is a backup of the Vaultwarden data directory (`db.sqlite3`, `rsa_key.pem`, attachments), not only the export. With the container stopped, copy the whole volume and keep `rsa_key.pem` with it (without it the existing tokens stop being valid). `scripts/backup-restore-test.sh` automates the test in the development environment, using only Docker: it records the **decrypted** vault contents, takes a cold backup of the volume, restores it into a new instance (another container, another volume, port 8223), signs in to the restored instance and compares items, folders and values. Run it before the first write in production, pointing `SRC_CONTAINER`, `SRC_VOLUME` and `SRC_URL` at your environment:

```sh
CLOUDWARDEN_EMAIL=test@account.example CLOUDWARDEN_PASSWORD='password' scripts/backup-restore-test.sh
```

## User IP addresses and login rate limits
The Cloudwarden proxy sends the user's real IP to Vaultwarden in `X-Real-IP` and `X-Forwarded-For` (taken from Nextcloud's `getRemoteAddress()`). Without it Vaultwarden would only see the IP of the Nextcloud server and the login rate limit would be shared by everyone. Requirements:
- Vaultwarden: `IP_HEADER` must name one of the two (the default `X-Real-IP` works). If Vaultwarden sits behind its own reverse proxy, that proxy must pass the header on without overwriting it with the Nextcloud IP.
- Vaultwarden limits per IP: `prelogin` counts against `UNAUTHENTICATED_RATELIMIT_*` (default: burst of 50, then 1 per minute) and login against `LOGIN_RATELIMIT_*` (default: burst of 10, then 1 every 60 s). With the real IP forwarded, each user has their own limit; without it everyone shares the Nextcloud server's. Each unlock performs 1 `prelogin` and 1 login.
- Nextcloud: if it is behind a reverse proxy, configure `trusted_proxies` (and `forwarded_for_headers`) so that `getRemoteAddress()` returns the user's IP, not the proxy's.

## Attachments
Cloudwarden downloads, uploads and removes attachments (up to 25 MB of plaintext file; 32 MiB encrypted), always encrypted in the browser. The PHP proxy holds the whole file in memory in both directions, so Nextcloud's PHP needs `post_max_size`, `upload_max_filesize` and `memory_limit` above ~70 MiB (the Nextcloud defaults usually exceed this) and, if there is a reverse proxy in front (nginx, Apache), `client_max_body_size`/`LimitRequestBody` of at least 32 MiB. The Vaultwarden server limits attachments per account (`USER_ATTACHMENT_LIMIT`) and per organization (`ORG_ATTACHMENT_LIMIT`). Attachments of organization items can be downloaded, but not uploaded or removed (those items are read-only).

## E-mail two-step login and remembered device
Cloudwarden accepts two-step login with an authenticator app and by e-mail. For e-mail, **Vaultwarden must have SMTP configured** (`SMTP_HOST`, `SMTP_FROM` and so on); without it sending the code fails and the app shows "Could not send the code. Please try again." The "Remember this device for 30 days" option stores in the browser a Vaultwarden token (provider 5) that skips **only the second factor**, in that browser. The master password is still required on every unlock, so the token alone does not open the vault. Even so: use the option only on your own devices; the token is deleted if the server rejects it, and it can be revoked in Vaultwarden (deauthorize sessions/devices). Duo, YubiKey and WebAuthn are not supported; accounts that only have those methods get a clear message.

## Threat model (summary)
- A compromised Nextcloud or administrator serves malicious JavaScript → it sees the master password. There is no complete technical mitigation (true of any web client). Reduce the risk: few apps, an up to date Nextcloud, access through a VPN only.
- XSS in **any** app on the same domain shares the same trust boundary (Cloudwarden's CSP does not protect against it).
- The PHP proxy sees the authentication hash, the tokens and encrypted data, never the master password or the key. Bodies and headers are not logged; tokens stay only in browser memory, except for the encrypted copy of the optional [quick unlock](quick-unlock.md).
- Keys in memory cannot be reliably wiped in JavaScript; mitigation: automatic lock (15 min), the Lock button and an abandonment timeout during two-step login.

## No affiliation
Compatible with the Bitwarden/Vaultwarden protocol. **Not affiliated with Bitwarden Inc.** and does not use its brand.

## Optional integrated sign-up

The option **Automatic account creation using the Nextcloud institutional email**
(Cloudwarden administration) is off by default. When enabled, the app looks up
only the account matching the system e-mail of the Nextcloud session; the e-mail
cannot be edited on the sign-up screen. A Vaultwarden outage is not treated as a
missing account.

Operator prerequisites:

- Managed system e-mail addresses (with the Nextcloud local backend,
  `allow_user_to_change_email=false`). Missing, invalid or user-editable
  addresses block the managed flow (vault creation). The additional/preferred
  e-mail is not used, and no address is made up from the UID. Regular sign-in
  remains available in those cases and also when the administrative lookup is
  unavailable: unlocking an existing vault does not depend on the administrative
  credential.
- Vaultwarden 1.37.5, working SMTP and `SIGNUPS_VERIFY=true`. Configure the list
  of allowed domains according to your policy.
- A reliable distributed cache (Redis recommended), to reuse the administrative
  session and limit concurrent authentication attempts.
- The **original** administration token, not its Argon2id hash, in a secret file
  outside the web root, readable only by the PHP process/administrator. This
  credential has broad administrative powers in Vaultwarden. Enable the option
  only if Nextcloud and its cache are inside the same trust perimeter. The app
  uses only the administrative login and the lookup of one account by e-mail; it
  offers no proxy for administrative routes and never hands the token, cookie or
  administrative response to the browser.

Add the values below to Nextcloud's `config.php` (example; mount the secret file
separately):

```php
'allow_user_to_change_email' => false,
'cloudwarden_provisioning_url' => 'https://vault.example.test',
'cloudwarden_provisioning_token_file' => '/run/secrets/cloudwarden-vaultwarden-admin',
```

The URL must exactly match the normalized URL saved in the Cloudwarden settings.
Changing that setting disables the integration until the operator updates the
binding. Do not write the token into scripts, initial state variables or reports.
Store the secret file securely and restrict administrative access to a trusted
network whenever possible.

On the first visit, the user selects **Create my vault**, receives Vaultwarden's
native verification link, copies the link address into the Cloudwarden form and
sets a unique master password of at least 16 characters. Verification is still
required even with a managed institutional address. The Argon2id, symmetric and
RSA keys are generated in the browser. The server receives the authentication
hash and the encrypted keys, never the plaintext master password. After
registration the app tries to unlock the vault; on later visits only the unlock
screen is shown. Accounts that were invited but not initialized can also be
registered when the domain policy allows it.

The integration depends on the administrative and registration endpoints of the
tested Vaultwarden version; validate them before upgrading. It does not change
existing accounts or vaults, and does not automatically join an organization or
collections. When the option is disabled, regular sign-in works again.

## Native SSO authentication (OpenID Connect)

Optional and off by default. Step by step, requirements, limits and
troubleshooting: [`SSO.md`](SSO.md).

The three modes (e-mail and master password, integrated sign-up and SSO) are
mutually exclusive. SSO mode does not use the administrative credential of
integrated sign-up. When the `authentication_mode` key does not exist, an existing
integrated sign-up configuration is kept as the migration default.

If SSO mode is selected but the `cloudwarden_sso_vault_url` binding does not match
the saved URL, the app shows a notice and keeps only the e-mail and master
password sign-in, which a server with `SSO_ONLY=true` refuses. A user without a
valid system e-mail gets the same fallback, except with `SSO_ONLY=true`, where
only a notice is shown.

## Custom display name

In the Cloudwarden administration settings, fill in **Application display name**
and save. The option applies to the whole instance; the main menu, tab title,
unlock/account creation screen, accessible vault title and administration section
use the same value after reloading the page. The name accepts up to 80 Unicode
characters of plain text. Leave the field empty to go back to Cloudwarden.

The technical identifier `cloudwarden`, the URL, the icon, permissions,
integrations, translation identifiers and the package name in the app store do not
change. The setting is stored in `display_name` (appconfig). Do not edit
`info.xml` or the Nextcloud core to rename an installation.
