<img src="assets/icon.svg" width="64" height="64" alt="">

# Cloudwarden

**Your Vaultwarden vault, inside Nextcloud.** Cloudwarden is a Nextcloud app that opens a [Vaultwarden](https://github.com/dani-garcia/vaultwarden)
(Bitwarden-compatible) vault in the browser, with end-to-end encryption: the master password and the keys never leave the browser.

*[Leia em português](README.pt-BR.md)*

> Cloudwarden is an independent open source project. It is **not affiliated with Bitwarden Inc.** and does not use its brand.
> It has **not had an external security audit** yet. Read [Security](#security) before trusting it with your passwords.

## Screenshots

<a href="docs/screenshots/vault.png"><img src="docs/screenshots/vault.png" width="400" alt="Vault list with a login open"></a>
<a href="docs/screenshots/edit-item.png"><img src="docs/screenshots/edit-item.png" width="400" alt="Editing a login"></a>
<a href="docs/screenshots/generator.png"><img src="docs/screenshots/generator.png" width="400" alt="Password generator"></a>
<a href="docs/screenshots/unlock.png"><img src="docs/screenshots/unlock.png" width="400" alt="Unlock screen"></a>
<a href="docs/screenshots/admin-settings.png"><img src="docs/screenshots/admin-settings.png" width="400" alt="Administration settings"></a>

## Features

- Sign in with PBKDF2 or Argon2id accounts, two-step login with an authenticator app or e-mail code, and optional "remember this device".
- Search and filter logins, notes, cards, identities, folders, favorites and the trash. Copy any value, with the clipboard cleared after 30 seconds.
- TOTP codes with a countdown, password and passphrase generator, automatic lock after 15 minutes of inactivity.
- Optional quick unlock with Touch ID, Windows Hello or a security key (passkey with WebAuthn PRF), off by default and per device. See [`docs/quick-unlock.md`](docs/quick-unlock.md).
- Create, edit, trash, restore and delete items and folders. Fields the app does not edit (custom field types, URI match rules, re-prompt, password history) are preserved.
- Attachments: upload, download and remove, always encrypted in the browser.
- Read items and collections of **organizations**, and **SSH keys** (read-only).
- Interface in English (default) and Portuguese (Brazil). Accessibility checked with axe (WCAG 2.2 AA).

Not supported yet: accounts using the V2 encryption format (COSE), Duo / YubiKey / WebAuthn two-step login, editing organization items, and
newer item types (bank account, driver's license, passport).

## How it works

```
Browser ──(same origin)──▶ Nextcloud PHP proxy ──(HTTPS)──▶ Vaultwarden
 │                          relays encrypted data and
 └ all cryptography         authentication credentials
   happens here             (never sees the master password or keys)
```

The browser derives the keys and encrypts and decrypts everything. The Nextcloud app only forwards requests to the Vaultwarden address set by the
administrator, through a strict allowlist of routes. Tokens and keys stay in browser memory and disappear when the vault locks; the optional quick unlock keeps an encrypted copy that only your passkey can open.

## Requirements

- Nextcloud 33–35 and PHP 8.3+, served over HTTPS (the browser needs WebCrypto).
- A Vaultwarden reachable over HTTPS from the Nextcloud server. Tested with Vaultwarden 1.37.
- A browser with WebCrypto and Web Workers.

## Install

Download `cloudwarden-<version>.tar.gz` and `SHA256SUMS` from the [latest release](https://github.com/lfals/cloudwarden/releases/latest), verify it and install:

```bash
sha256sum -c SHA256SUMS                    # or: shasum -a 256 -c SHA256SUMS
tar -xzf cloudwarden-*.tar.gz -C /path/to/nextcloud/custom_apps/
php occ app:enable cloudwarden
```

Or build it from source (Node 24+):

```bash
npm install
bash scripts/package.sh                    # creates build/cloudwarden-<version>.tar.gz
```

Run `php occ upgrade` after replacing the app folder with a newer version.

Then, as an administrator, open *Administration → Cloudwarden* and enter the HTTPS address of your Vaultwarden. Back up your Vaultwarden data
**before** using the write features. The full guide (network, rate limits, IP forwarding, SMTP, backups) is in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). To enable single sign-on, see [`docs/SSO.md`](docs/SSO.md).

## Security

- Independent reimplementation of the Bitwarden client protocol: no code was copied from other clients. Behavior was checked against a real Vaultwarden
  and against the official `bw` CLI (alternating edits, attachments, backup and restore).
- Threat model, what was reviewed and the accepted risks: [`docs/security-review.md`](docs/security-review.md).
- **No external audit.** If you control the Nextcloud server you control the JavaScript that runs the cryptography, so this is not a defense against a
  compromised Nextcloud. Keep your own backups of the vault.
- Found a vulnerability? Please follow [`SECURITY.md`](SECURITY.md) instead of opening a public issue.

## Development

```bash
npm install && npm test                      # unit tests (Vitest)
composer install && vendor/bin/phpunit      # PHP tests
docker compose -f dev/compose.yaml up -d    # Nextcloud (8180), Vaultwarden (8222) and a test mail server (8025)
npm run e2e:setup                           # test accounts and seed data
```

| Command | Covers |
|---|---|
| `npm test` | cryptography, session, proxy transport, i18n |
| `npm run lint`, `npm run typecheck`, `npm run l10n:check`, `npm run check:security` | ESLint, TypeScript, complete translations, no `v-html` / `console.log` in `src/` |
| `vendor/bin/phpunit`, `composer psalm`, `composer psalm:taint` | PHP proxy, route policy, admin settings, static analysis |
| `CLOUDWARDEN_E2E_CHANNEL=chrome npm run e2e` | Playwright in a real browser (logins, two-step, TOTP, auto-lock, CRUD, attachments, organizations, axe) |
| `CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=… CLOUDWARDEN_PASSWORD=… npx vitest run tests/integration` | write and organization interoperability against a real Vaultwarden |
| `scripts/interop-bw.sh` | edits alternated between the app and the official `bw` CLI |
| `scripts/backup-restore-test.sh` | cold backup and proven restore |

Everything runs in containers; nothing needs to be installed on the host. More: [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/api-notes.md`](docs/api-notes.md)
(observed Vaultwarden API), [`docs/accessibility.md`](docs/accessibility.md), [`docs/interop-report-phase1.md`](docs/interop-report-phase1.md).

## License

[AGPL-3.0-or-later](LICENSES/AGPL-3.0-or-later.txt). Third-party material is listed in [`docs/THIRD-PARTY.md`](docs/THIRD-PARTY.md).
Contributions are accepted under the [Developer Certificate of Origin](https://developercertificate.org/) (`git commit -s`).
