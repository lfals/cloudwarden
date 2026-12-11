<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- Rewritten app store description, with a feature overview and ways to support the project, and without the security and
  privacy section.

## 0.2.0 - 2026-12-10

### Added

- Optional quick unlock with Touch ID, Windows Hello or a security key (passkey with WebAuthn PRF), off by default and enabled per device.
- Password generator available directly from the vault, without editing an item.
- Username and e-mail generator: plus-addressed, catch-all and random.
- Minimum number of digits and symbols in generated passwords.
- First release on the Nextcloud App Store.

### Changed

- Redesigned generator.
- The administration page only describes automatic account creation when that mode is selected; setup instructions for unavailable authentication modes are in a collapsible section.
- Lock, generator and quick unlock are grouped in an options menu at the bottom of the sidebar.
- The login screen follows the Vaultwarden SSO policy: signing in with the master password stays available next to SSO, and only SSO is shown when the server requires it.

## 0.1.0 - 2026-12-07

### Added

- Native single sign-on (OpenID Connect) through Vaultwarden, off by default.
- Managed vault account creation on first use, off by default.
- E-mail pre-filled from the Nextcloud account, and a "Remember e-mail on this device" option.
- Administrators can change the app's display name.

### Changed

- English is now the source language, with Portuguese (Brazil) as a translation.

### Fixed

- Cancelling two-step login returns the focus to the e-mail field.

## 0.0.2 - 2026-11-28

- First public release: Vaultwarden client with in-browser encryption.
