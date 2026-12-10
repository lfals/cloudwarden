# Contributing to Cloudwarden

Thanks for your interest. Bug reports, fixes, translations and documentation are welcome.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Security problems: do **not** open a public issue, follow [`SECURITY.md`](SECURITY.md).
- This project reimplements the Bitwarden client protocol independently. **Do not copy code** from other clients or from sources without a compatible license;
  describe the behavior you observed instead (see `docs/api-notes.md` for how that is documented).

## Setting up

```bash
npm install                                 # the repository sets legacy-peer-deps in .npmrc
composer install
docker compose -f dev/compose.yaml up -d    # Nextcloud, Vaultwarden and a test mail server, all in containers
npm run e2e:setup                           # test accounts and seed data
```

Nothing needs to be installed on the host besides Node 24+, PHP 8.3+, Composer and Docker. The app is mounted into the dev Nextcloud
(`http://localhost:8180`, `admin` / `admin`), so `npm run build` is enough to see a change after a browser refresh.

## Checks that must pass

```bash
npm run lint && npm run typecheck && npm run l10n:check && npm run check:security
npm test
vendor/bin/phpunit && composer psalm && composer psalm:taint
CLOUDWARDEN_E2E_CHANNEL=chrome npm run e2e   # needs the dev containers; uses the installed Chrome
```

CI runs the same checks on every pull request. Please add tests with your change: unit tests for logic, an E2E test for user-visible behavior.
Changes that touch the cryptography or the write path should also be exercised against a real Vaultwarden
(`tests/integration`, `scripts/interop-bw.sh`).

## Translations

User-visible strings use `t('cloudwarden', '...')` with the **English** text as the source (the default language; any locale without a translation shows English). Add the Portuguese (pt_BR) translation to `scripts/l10n-pt_BR.json` and run `npm run l10n`;
`npm run l10n:check` fails when a string is missing or unused. To add a language, extend `scripts/gen-l10n.mjs`.

## Commits and pull requests

- One logical change per commit, with a message in the style of the history (`type(scope): summary`).
- Sign off every commit: `git commit -s`. This certifies the [Developer Certificate of Origin](https://developercertificate.org/).
- Describe what changed, why, and how you verified it. Say plainly what you did not test.

## License

By contributing you agree that your work is licensed under [AGPL-3.0-or-later](LICENSES/AGPL-3.0-or-later.txt).

## Releasing

From a clean `main`:

```bash
scripts/release.sh <X.Y.Z> --dry-run   # preview the generated changelog section
scripts/release.sh <X.Y.Z>             # changelog, version bump, commit, tag and package
```

Add user-facing changes to the `## [Unreleased]` section of `CHANGELOG.md`, in English: it is what administrators read in the App Store. The release script turns that section into the new version. If it is empty, the script generates it from the conventional commits since the last tag (`feat` as Added, `fix` as Fixed, `refactor`/`perf` as Changed; `docs`, `chore`, `test` and `ci` are left out). The script does not push: it prints the next steps, including `scripts/sign-release.sh`, which signs the archive for the App Store upload form.

### Signing

`scripts/package.sh` signs the app (`appinfo/signature.json`) when it finds the key and certificate in `~/.nextcloud/certificates/cloudwarden.{key,crt}`, or in the paths set by `CLOUDWARDEN_KEY` and `CLOUDWARDEN_CRT`. It needs Docker. Without them it builds an unsigned package for local use. Signing happens on the maintainer's machine; never commit the key or put it in CI.

To check a package, install it on a test instance and run `php occ integrity:check-app cloudwarden`: no output means the signature is valid.
