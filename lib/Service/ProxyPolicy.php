<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cofre\Service;

/**
 * Política do proxy: allowlist exata por método + rota (D10), URL do servidor
 * definida só pelo admin (D9/D20) e cabeçalhos repassados em allowlist (D21).
 */
final class ProxyPolicy {
	/** @var array<string, list<string>> método => regex de rotas permitidas (Fase 1) */
	private const ROUTES = [
		'POST' => [
			'#^identity/accounts/prelogin$#',
			'#^identity/connect/token$#',
		],
		'GET' => [
			'#^api/sync$#',
		],
	];

	/** Cabeçalhos do cliente repassados ao Vaultwarden. */
	private const FORWARD_HEADERS = [
		'content-type', 'bitwarden-client-version', 'bitwarden-client-name',
		'device-type', 'auth-email',
	];

	public const TOKEN_HEADER = 'X-Cofre-Authorization';

	/** Devolve o caminho upstream normalizado se permitido; senão null. */
	public function resolve(string $method, string $path): ?string {
		$method = strtoupper($method);
		if (str_contains($path, '%') || str_contains($path, '..') || str_contains($path, '//') || str_contains($path, "\0")) {
			return null;
		}
		$path = ltrim($path, '/');
		foreach (self::ROUTES[$method] ?? [] as $re) {
			if (preg_match($re, $path) === 1) {
				return $path;
			}
		}
		return null;
	}

	/**
	 * @param array<string, string> $incoming cabeçalhos do cliente (qualquer caixa)
	 * @return array<string, string>
	 */
	public function upstreamHeaders(array $incoming): array {
		$out = [];
		foreach ($incoming as $name => $value) {
			$lower = strtolower($name);
			if (in_array($lower, self::FORWARD_HEADERS, true)) {
				$out[$name] = $value;
			} elseif ($lower === strtolower(self::TOKEN_HEADER) && $value !== '') {
				$out['Authorization'] = $value; // remonta só no pedido upstream
			}
		}
		return $out;
	}

	/** Valida a URL base do Vaultwarden. `http` só em modo debug. Devolve a URL sem barra final. */
	public function validateBaseUrl(string $url, bool $debug): string {
		$p = parse_url(trim($url));
		if ($p === false || !isset($p['scheme'], $p['host']) || isset($p['user']) || isset($p['query']) || isset($p['fragment'])) {
			throw new \InvalidArgumentException('URL do servidor inválida');
		}
		$scheme = strtolower($p['scheme']);
		if ($scheme !== 'https' && !($debug && $scheme === 'http')) {
			throw new \InvalidArgumentException('A URL do servidor deve ser HTTPS');
		}
		$port = isset($p['port']) ? ':' . $p['port'] : '';
		$path = rtrim($p['path'] ?? '', '/');
		return $scheme . '://' . $p['host'] . $port . $path;
	}
}
