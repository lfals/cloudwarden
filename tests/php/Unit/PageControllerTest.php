<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Controller\PageController;
use PHPUnit\Framework\TestCase;

final class PageControllerTest extends TestCase {
	private function policy(): string {
		return PageController::contentSecurityPolicy()->buildPolicy();
	}

	public function testWorkerIsAllowedOnlyFromSelf(): void {
		$this->assertMatchesRegularExpression("/worker-src [^;]*'self'/", $this->policy());
	}

	public function testNeverAllowsEvalOrInlineScripts(): void {
		$policy = $this->policy();
		$this->assertStringNotContainsString("'unsafe-eval'", $policy, 'D7: o app não usa eval nem WASM');
		$this->assertDoesNotMatchRegularExpression("/script-src [^;]*'unsafe-inline'/", $policy);
		$this->assertDoesNotMatchRegularExpression("/script-src [^;]*'wasm-unsafe-eval'/", $policy);
	}

	public function testDoesNotOpenConnectionsToArbitraryHosts(): void {
		// O navegador só fala com o Nextcloud (mesma origem): o proxy PHP é quem chama o Vaultwarden.
		$this->assertDoesNotMatchRegularExpression('/connect-src [^;]*(\*|https?:)/', $this->policy());
	}
}
