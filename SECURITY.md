# Security policy

Cloudwarden handles password vaults, so security reports are taken seriously. It has **not had an external audit** (see the README), which makes careful
reports from the community especially valuable.

## Reporting a vulnerability

**Please do not open a public issue** for a security problem. Use GitHub's private reporting instead:
*Security → Report a vulnerability* in this repository. Include what you found, how to reproduce it, and the impact you expect. You should get a first reply
within a week.

## In scope

- Anything that leaks the master password, the encryption keys, tokens or decrypted vault data (including to the Nextcloud server, logs or other apps).
- Weaknesses in the PHP proxy: bypassing the route allowlist, reaching a server other than the configured Vaultwarden, header injection, request smuggling.
- Cryptographic mistakes (key derivation, MAC verification, key handling, randomness).
- Data loss or corruption caused by the write features (editing or deleting items, attachments).
- Cross-site scripting or Content-Security-Policy bypasses in the app.

## Out of scope

- A compromised Nextcloud server or administrator: whoever controls the server controls the JavaScript that runs the cryptography. This is a known, documented
  limit (see `docs/revisao-seguranca.md`).
- Vulnerabilities in Nextcloud, Vaultwarden or the Bitwarden clients themselves. Report those to their projects.
- Findings that need physical access to an unlocked device.

## Supported versions

Only the latest release and the `main` branch receive fixes while the project is in the 0.x series.
