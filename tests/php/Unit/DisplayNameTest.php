<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Vitor Mattos
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Tests\Unit;

use OCA\Cloudwarden\Service\DisplayName;
use OCA\Cloudwarden\Settings\AdminSection;
use OCP\IAppConfig;
use OCP\IL10N;
use OCP\IURLGenerator;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class DisplayNameTest extends TestCase {
	private function service(string $saved): DisplayName {
		$config = $this->createMock(IAppConfig::class);
		$config->method('getValueString')->with('cloudwarden', 'display_name', '')->willReturn($saved);
		$l10n = $this->createMock(IL10N::class);
		$l10n->method('t')->with('Cloudwarden')->willReturn('Cloudwarden');
		return new DisplayName($config, $l10n);
	}

	public function testDefaultAndInvalidStoredNameFallBack(): void {
		foreach (['', '   ', '<b>', str_repeat('x', 81)] as $saved) {
			$this->assertSame('Cloudwarden', $this->service($saved)->get());
			$this->assertSame('', $this->service($saved)->configured());
		}
	}

	public function testLiteralNameAndAdminSectionShareTheSetting(): void {
		$name = 'Cofre de senhas — Exemplo & equipe';
		$service = $this->service($name);
		$section = new AdminSection($service, $this->createMock(IURLGenerator::class));
		$this->assertSame($name, $service->get());
		$this->assertSame($name, $section->getName());
		$this->assertSame('cloudwarden', $section->getID());
	}

	public function testUnicodeLengthAndWhitespace(): void {
		$this->assertSame('Cofre 🔐', DisplayName::normalize("\u{00A0}Cofre 🔐  "));
		$this->assertSame(str_repeat('á', 80), DisplayName::normalize(str_repeat('á', 80)));
		$this->assertSame('', DisplayName::normalize('  '));
		// Spacing marks are visible on their own.
		$this->assertSame("\u{0903}", DisplayName::normalize("\u{0903}"));
		// Invisible joiners stay valid next to visible characters.
		$this->assertSame("👩\u{200D}💻", DisplayName::normalize("👩\u{200D}💻"));
	}

	#[DataProvider('invalidNames')]
	public function testRejectsInvalidNames(string $name): void {
		$this->expectException(\InvalidArgumentException::class);
		DisplayName::normalize($name);
	}

	public static function invalidNames(): array {
		return [
			['<img src=x>'],
			["foo\nbar"],
			["foo\0bar"],
			["a\u{202E}b"],
			["a\u{2066}b"],
			["a\u{2028}b"],
			[str_repeat('🔐', 81)],
			["\xff"],
			[str_repeat(' ', 600)],
			["\u{200B}"],
			["\u{2060}\u{FEFF}"],
			["\u{3164} \u{2800}"],
			["\u{2065}"],
			["\u{FFF0}\u{E0000}"],
			['0'],
		];
	}
}
