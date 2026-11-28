<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Settings;

use OCP\IL10N;
use OCP\IURLGenerator;
use OCP\Settings\IIconSection;

class AdminSection implements IIconSection {
	public function __construct(private IL10N $l, private IURLGenerator $urls) {
	}

	#[\Override]
	public function getID(): string {
		return 'cloudwarden';
	}

	#[\Override]
	public function getName(): string {
		return $this->l->t('Cloudwarden');
	}

	#[\Override]
	public function getPriority(): int {
		return 80;
	}

	#[\Override]
	public function getIcon(): string {
		return $this->urls->imagePath('cloudwarden', 'app.svg');
	}
}
