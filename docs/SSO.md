<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-FileCopyrightText: 2026 Vitor Mattos
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Enabling single sign-on (OpenID Connect)

With SSO enabled, what the Cloudwarden screen offers follows the Vaultwarden
server:

| Vaultwarden | Cloudwarden screen |
|---|---|
| `SSO_ENABLED=true`, `SSO_ONLY=false` | E-mail and master password and, below it, **Use single sign-on** |
| `SSO_ENABLED=true`, `SSO_ONLY=true` | Only SSO: an e-mail field, filled in with the Nextcloud e-mail, and **Use single sign-on** |
| `SSO_ENABLED=false` | Only e-mail and master password |

SSO only authenticates: the master password is still needed to decrypt the vault,
in the browser, after returning from the provider.

The app finds this out by itself: the Nextcloud server sends Vaultwarden a token
request without any credential and reads why it was refused. The answer is cached
for one minute, so a change on the server takes up to that long to appear. If it
cannot be read, both sign-ins are shown and that result is kept for 15 seconds:
page loads after that ask again. Vaultwarden still enforces its own policy. The cache needs a
[memory cache](https://docs.nextcloud.com/server/latest/admin_manual/configuration_server/caching_configuration.html)
in Nextcloud; without one, every page load asks Vaultwarden.

These refusals are expected, but Vaultwarden logs each one as `[ERROR]`
(`SSO sign-in is required`, `client_id cannot be blank` or `SSO sign-in is not
available`). They do not count against the Vaultwarden login rate limit. A rule in
your proxy or Fail2ban that counts `400` answers of `/identity/connect/token`
could block the Nextcloud server: exempt it.

This guide covers what is specific to Cloudwarden and using **Nextcloud as the
identity provider**. Everything about the Vaultwarden server is in its official
documentation:

| Subject | Official documentation |
|---|---|
| SSO: variables, accounts, e-mail, other providers, troubleshooting | [Enabling SSO support using OpenId Connect](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-SSO-support-using-OpenId-Connect) |
| All `SSO_*` variables, with defaults | [`.env.template`](https://github.com/dani-garcia/vaultwarden/blob/main/.env.template) |
| How to configure the server | [Configuration overview](https://github.com/dani-garcia/vaultwarden/wiki/Configuration-overview) |
| Reverse proxy | [Proxy examples](https://github.com/dani-garcia/vaultwarden/wiki/Proxy-examples) |
| Administration panel | [Enabling admin page](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-admin-page) |
| Backup and restore | [Backing up your vault](https://github.com/dani-garcia/vaultwarden/wiki/Backing-up-your-vault) |

Tested with Nextcloud 35, the OIDC Identity Provider app 2.6.4 and Vaultwarden
1.37.4 (first access, master password creation and signing in again). The API
contract was written against Vaultwarden 1.37.5. Test it in your environment
before opening it to other people.

## Before you start

- [Back up Vaultwarden](https://github.com/dani-garcia/vaultwarden/wiki/Backing-up-your-vault),
  the Nextcloud `config.php` and the proxy configuration.
- Nextcloud and Vaultwarden need HTTPS, and each must be able to reach the other.
- You need a configurable **reverse proxy** in front of Vaultwarden (step 3).
- With the settings in this guide, an existing Vaultwarden account is **not
  linked** to SSO: it keeps signing in with the master password. To test, use an
  e-mail that has no vault yet. Do not enable automatic association by e-mail
  without a reviewed migration policy; see
  [Account and Email handling](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-SSO-support-using-OpenId-Connect#account-and-email-handling).

In the examples, `cloud.example.test` is Nextcloud and `vault.example.test` is
Vaultwarden.

## 1. Identity provider (Nextcloud)

Any OpenID Connect provider accepted by Vaultwarden works. To use Nextcloud
itself:

```bash
php occ app:install oidc

CLIENT_ID=$(openssl rand -hex 24)
CLIENT_SECRET=$(openssl rand -hex 24)
php occ oidc:create "Vaultwarden" https://vault.example.test/identity/connect/oidc-signin \
  --type=confidential --algorithm=RS256 --token_type=jwt \
  --allowed_scopes="openid profile email offline_access" \
  --client_id="$CLIENT_ID" --client_secret="$CLIENT_SECRET"
```

Keep the ID and the secret for step 2 and do not commit them. The output of
`occ oidc:create` may show the secret: do not paste it into logs or tickets. If
not every user should have a vault, restrict the client to the authorized groups
in the OIDC app settings.

Check discovery; the `issuer` value is what goes into `SSO_AUTHORITY`:

```bash
curl https://cloud.example.test/.well-known/openid-configuration
```

### User e-mail

SSO uses the **system e-mail** of the Nextcloud account, and the app requires that
users cannot change it themselves. Do not allow duplicated addresses:

```bash
php occ user:setting <user> settings email person@example.test
php occ config:system:set allow_user_to_change_email --value=false --type=boolean
```

Vaultwarden also requires the provider to send `email_verified=true`. The
Nextcloud OIDC app uses the verification state of the account, which usually stays
"not verified" (and is reset when the account is updated). Sign-in then fails with
`You need to verify your email with your provider` in the Vaultwarden log.

The OIDC app can declare every address verified, without checking anything.

> **Warning:** this applies to every user and every OIDC client of the Nextcloud,
> and other applications may link accounts by a "verified" e-mail. Use it only if
> **every** address the provider can send is set and checked by the
> administration, and stays that way: not if anyone can register or change their
> own e-mail, including through guest accounts or another user backend. Combined
> with `SSO_SIGNUPS_MATCH_EMAIL=true`, it would allow taking over another person's
> vault. If you cannot guarantee this, verify addresses some other way or use
> another identity provider.

```bash
php occ config:app:set oidc overwrite_email_verified --value=true --type=string
```

## 2. Vaultwarden

Follow the [official SSO documentation](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-SSO-support-using-OpenId-Connect#configuration).
These are the values Cloudwarden was tested with:

```dotenv
SIGNUPS_ALLOWED=false
SSO_ENABLED=true
SSO_ONLY=false
SSO_SIGNUPS_ALLOWED=true
SSO_SIGNUPS_MATCH_EMAIL=false
SSO_ALLOW_UNKNOWN_EMAIL_VERIFICATION=false
SSO_AUTHORITY=https://cloud.example.test
SSO_PKCE=true
SSO_SCOPES=email profile offline_access
SSO_AUTH_ONLY_NOT_SESSION=false
SSO_CLIENT_ID=...
SSO_CLIENT_SECRET=...
```

What matters to Cloudwarden:

- `DOMAIN` must be the same URL configured in Cloudwarden.
- `SIGNUPS_ALLOWED` defaults to `true`, which lets anyone who reaches the server
  register with a password, bypassing the identity provider. Keep it `false`; SSO
  sign-up is controlled by `SSO_SIGNUPS_ALLOWED`. A non-empty
  `SIGNUPS_DOMAINS_WHITELIST` **overrides both**: it reopens password sign-up for
  the listed domains.
- `SSO_ONLY=false` keeps master password sign-in. With `true`, Vaultwarden rejects
  it and the app hides the e-mail and master password form. Vaults that are not
  linked to SSO can then no longer be opened, and with
  `SSO_SIGNUPS_MATCH_EMAIL=false` existing vaults are **never** linked. Before
  enabling it, make sure every existing vault can sign in through SSO; see
  [Account and Email handling](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-SSO-support-using-OpenId-Connect#account-and-email-handling).
- `offline_access` in `SSO_SCOPES` is required to renew the session.
- Set the client secret through your secret management mechanism, never in
  Nextcloud or in the browser, and keep `SSO_DEBUG_TOKENS` off.

## 3. Callback bridge in the reverse proxy

This part belongs to Cloudwarden and is not in the Vaultwarden documentation.
Vaultwarden always returns the web sign-in to `DOMAIN/sso-connector.html`; the
proxy has to recognize the flows started by Cloudwarden (`state` with the `cw1-`
prefix) and redirect them to Nextcloud. All others still go to the web vault.

With Nginx, inside the server that serves Vaultwarden (the rest of the
configuration, such as WebSocket and upload size, is in the
[official examples](https://github.com/dani-garcia/vaultwarden/wiki/Proxy-examples)):

```nginx
location = /sso-connector.html {
    access_log off;
    if ($arg_state ~ "^cw1-[A-Za-z0-9_-]{43}$") {
        add_header Cache-Control "no-store" always;
        add_header Referrer-Policy "no-referrer" always;
        return 303 "https://cloud.example.test/index.php/apps/cloudwarden/#cloudwarden-sso?$args";
    }
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_pass http://vaultwarden:80;
}
```

- The destination is **fixed**; never derive it from request parameters.
- If Nextcloud is installed in a subfolder, include it in the destination. If
  Vaultwarden itself is in a subfolder, include it in the `location`.
- If whatever terminates HTTPS cannot redirect based on a parameter (for example,
  `tailscale serve`), put an Nginx between it and Vaultwarden.
- The authorization code travels in the URL fragment, which never reaches the
  Nextcloud server. Avoid logging query strings and referrers of these endpoints.
- Do not change the origin domain of the web vault, and do not serve it as active
  content on the Nextcloud domain.

Test before going on (the first must answer `303`, the second `200`):

```bash
S=cw1-$(printf 'a%.0s' $(seq 1 43))
curl -s -o /dev/null -w '%{http_code}\n' "https://vault.example.test/sso-connector.html?state=$S&code=x"
curl -s -o /dev/null -w '%{http_code}\n' "https://vault.example.test/sso-connector.html?state=other&code=x"
```

## 4. Cloudwarden

1. Confirm in `config.php` that the bridge is installed for this URL, which must be
   identical to the one saved in Cloudwarden:

   ```bash
   php occ config:system:set cloudwarden_sso_vault_url --value=https://vault.example.test
   ```

2. In **Administration → Cloudwarden**, choose **Native SSO (OpenID Connect)** under
   **Authentication mode** and save. The option is only available after item 1.

3. Open the app as a user with a system e-mail, select **Use single sign-on** and
   create the master password (at least 16 characters). Lock and sign in again to
   check access to an existing account.

4. Also check that an existing account still signs in with e-mail and master
   password.

Keep Nextcloud locking enabled: creating the password takes an exclusive lock per
account to prevent two concurrent sign-ups.

## How it works and limits

- The browser starts authorization in the same tab with a random `state` and PKCE
  S256. Only the temporary verifier and the transaction data stay in
  `sessionStorage`, for at most five minutes. Tokens, master password and keys stay
  in memory.
- The code is exchanged through the Vaultwarden API. The app requires the profile
  e-mail to be verified and to be the system e-mail of the Nextcloud session. With
  `SSO_ONLY=true` that e-mail comes filled in and can be edited: the profile must
  then match what was typed. The field does not choose the account; the provider
  does. With Nextcloud as the provider it always returns the Nextcloud e-mail, so
  editing only helps with a provider that knows the person by another address.
- For a new account, the browser generates the keys (Argon2id) and initializes the
  vault; the server revalidates the profile and does not accept an e-mail from the
  form: a new vault can only be created for the Nextcloud e-mail. The Vaultwarden
  server remains responsible for rejecting initialization of existing accounts.
- In the SSO flow, TOTP is the only Vaultwarden second factor supported. Other
  factors are neither disabled nor bypassed.
- Next to the password form, SSO always uses the Nextcloud e-mail; password
  sign-in accepts any vault on the same Vaultwarden.
- Locking erases local tokens and keys. SSO does not recover a forgotten master
  password and does not guarantee immediate revocation of tokens: plan revocation
  at the provider and in Vaultwarden.
- Before production, also test two-step login, mismatched e-mail, disabled user,
  expiry and replay.

## Troubleshooting

| Symptom | What to check |
|---|---|
| The SSO option is disabled in the administration | `cloudwarden_sso_vault_url` differs from the saved URL (trailing slash, `http`) |
| **Use single sign-on** does not appear | User without a system e-mail, `allow_user_to_change_email` is not `false`, or `SSO_ENABLED` is off in Vaultwarden |
| With `SSO_ONLY=true` the e-mail and password form still appears | The bridge is not configured for the URL, the server could not be reached, or the one-minute cache has not expired |
| "Single sign-on needs a valid managed institutional email" | User without a system e-mail, or `allow_user_to_change_email` is not `false` |
| "Could not authenticate with SSO" | The Vaultwarden log. For `You need to verify your email with your provider`, see [User e-mail](#user-e-mail) |
| The web vault opens instead of the app after the provider | The bridge from step 3 is not in the request path |
| "The authenticated account does not match the institutional email" (or "the email you entered") | The provider returned an e-mail other than the one expected |
| Forgot the master password of a test account | It cannot be reset. Delete the account in the [administration panel](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-admin-page) and sign in through SSO again. **The vault contents are lost** |

Other provider or server errors: [Troubleshooting](https://github.com/dani-garcia/vaultwarden/wiki/Enabling-SSO-support-using-OpenId-Connect#troubleshooting).

## Disabling

1. In **Administration → Cloudwarden**, go back to **Email and master password**.
   This is enough for the app.
2. To undo the rest: turn off `SSO_ENABLED` in Vaultwarden, remove the bridge from
   the proxy and, in Nextcloud:

   ```bash
   php occ config:system:delete cloudwarden_sso_vault_url
   php occ config:app:delete oidc overwrite_email_verified
   php occ app:disable oidc   # only if nothing else uses the provider
   ```

Accounts created through SSO remain and sign in with e-mail and master password.
