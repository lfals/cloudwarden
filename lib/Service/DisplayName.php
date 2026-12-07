<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Service;

use OCA\Cloudwarden\AppInfo\Application;
use OCP\IAppConfig;
use OCP\IL10N;

/** Single source of truth for the instance's presentation-only app name. */
final class DisplayName {
	public const CONFIG_KEY = 'display_name';
	public const MAX_LENGTH = 80;

	public function __construct(private IAppConfig $config, private IL10N $l10n) {
	}

	public function configured(): string {
		try {
			return self::normalize($this->config->getValueString(Application::APP_ID, self::CONFIG_KEY, ''));
		} catch (\InvalidArgumentException) {
			return '';
		}
	}

	public function get(): string {
		$name = $this->configured();
		return $name === '' ? $this->l10n->t('Cloudwarden') : $name;
	}

	/** Empty means restore the original translated name; other names remain literal. */
	public function save(string $name): string {
		$name = self::normalize($name);
		if ($name === '') {
			$this->config->deleteKey(Application::APP_ID, self::CONFIG_KEY);
		} else {
			$this->config->setValueString(Application::APP_ID, self::CONFIG_KEY, $name);
		}
		return $name;
	}

	public static function normalize(string $name): string {
		// Bound input before Unicode processing. Reject markup, control characters
		// and bidi override/isolate characters even for a privileged configuration.
		if (strlen($name) > self::MAX_LENGTH * 4 + 256 || !mb_check_encoding($name, 'UTF-8')
			|| preg_match('/[<>\p{Cc}\p{Zl}\p{Zp}\x{202A}-\x{202E}\x{2066}-\x{2069}]/u', $name) !== 0) {
			throw new \InvalidArgumentException('Invalid display name');
		}
		$name = preg_replace('/^\p{Zs}+|\p{Zs}+$/u', '', $name) ?? '';
		if (mb_strlen($name, 'UTF-8') > self::MAX_LENGTH) {
			throw new \InvalidArgumentException('Display name too long');
		}
		// A name made only of invisible characters would blank the menu and headings.
		// "0" is empty() to PHP, so Nextcloud would drop it from the tab title.
		if ($name === '0' || ($name !== '' && preg_match('/[^\p{Z}\p{Mn}\p{Me}\p{Cf}\x{115F}\x{1160}\x{2065}\x{2800}\x{3164}\x{FFA0}\x{FFF0}-\x{FFF8}\x{E0000}-\x{E0FFF}]/u', $name) !== 1)) {
			throw new \InvalidArgumentException('Display name is not visible');
		}
		return $name;
	}
}
