<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Service;

/**
 * Política do proxy: allowlist exata por método + rota (D10), URL do servidor
 * definida só pelo admin (D9/D20) e cabeçalhos repassados em allowlist (D21).
 */
final class ProxyPolicy {
	private const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
	/** Id de anexo do Vaultwarden (hexadecimal curto, ex.: "4e2987a8fd83cc865d52"). */
	private const ATTACHMENT_ID = '[A-Za-z0-9]{8,64}';

	/** Tipos de rota: o corpo e a resposta de anexos são binários e bem maiores que o JSON. */
	public const KIND_JSON = 'json';
	/** O navegador manda o arquivo CIFRADO como corpo bruto; o proxy monta o multipart que o Vaultwarden espera. */
	public const KIND_UPLOAD = 'upload';
	public const KIND_DOWNLOAD = 'download';
	/** Tamanho máximo de um anexo (já cifrado), na ida e na volta. */
	public const MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024;

	/**
	 * Rotas permitidas por método (regex exata, sem curingas). Cada fase libera só o que usa:
	 * Fase 1 leitura/login (e o envio do código do 2FA por e-mail); Fase 2 itens (criar, editar, lixeira, restaurar, excluir); Fase 3 pastas.
	 *
	 * @return array<string, list<non-empty-string>>
	 */
	private static function routes(): array {
		$id = self::UUID;
		$att = self::ATTACHMENT_ID;
		return [
			'POST' => [
				'#^identity/accounts/prelogin$#D',
				'#^identity/connect/token$#D',
				// 2FA por e-mail: o Vaultwarden só envia o código quando o cliente pede (rota pública, sem token).
				'#^api/two-factor/send-email-login$#D',
				'#^api/ciphers$#D',
				'#^api/folders$#D',
				// Anexos (Fase 5): metadados, depois o arquivo cifrado (ver KIND_UPLOAD).
				"#^api/ciphers/$id/attachment/v2$#D",
				"#^api/ciphers/$id/attachment/$att$#D",
			],
			'GET' => [
				'#^api/sync$#D',
				'#^api/accounts/profile$#D',
				"#^api/ciphers/$id/attachment/$att$#D",
				"#^attachments/$id/$att$#D",
			],
			'PUT' => [
				"#^api/ciphers/$id$#D",
				"#^api/ciphers/$id/(delete|restore)$#D",
				"#^api/folders/$id$#D",
			],
			'DELETE' => [
				"#^api/ciphers/$id$#D",
				"#^api/ciphers/$id/attachment/$att$#D",
				"#^api/folders/$id$#D",
			],
		];
	}

	/** Classifica a rota (já resolvida) pelo tipo de corpo e de resposta. */
	public function kind(string $method, string $path): string {
		$method = strtoupper($method);
		$path = ltrim($path, '/');
		if ($method === 'GET' && preg_match('#^attachments/#', $path) === 1) {
			return self::KIND_DOWNLOAD;
		}
		if ($method === 'POST' && preg_match('#^api/ciphers/' . self::UUID . '/attachment/' . self::ATTACHMENT_ID . '$#D', $path) === 1) {
			return self::KIND_UPLOAD;
		}
		return self::KIND_JSON;
	}

	/** Token JWT curto do download de anexo (`?token=`), que o Vaultwarden coloca na URL do anexo. */
	public function isDownloadToken(string $token): bool {
		return preg_match('/^[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,2048}\.[A-Za-z0-9_-]{1,2048}$/D', $token) === 1;
	}

	/** Cabeçalhos do cliente repassados ao Vaultwarden. */
	private const FORWARD_HEADERS = [
		'content-type', 'bitwarden-client-version', 'bitwarden-client-name',
		'device-type', 'auth-email',
	];

	public const TOKEN_HEADER = 'X-Cloudwarden-Authorization';

	/** Devolve o caminho upstream normalizado se permitido; senão null. */
	public function resolve(string $method, string $path): ?string {
		$method = strtoupper($method);
		if (str_contains($path, '%') || str_contains($path, '..') || str_contains($path, '//') || str_contains($path, "\0")) {
			return null;
		}
		$path = ltrim($path, '/');
		foreach (self::routes()[$method] ?? [] as $re) {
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
		$url = trim($url);
		// Espaços, caracteres de controle e barra invertida geram leituras diferentes entre parse_url e o cliente HTTP.
		if ($url === '' || preg_match('#[\s\x00-\x1f\x7f\\\\]#', $url) === 1) {
			throw new \InvalidArgumentException('URL do servidor inválida');
		}
		$p = parse_url($url);
		if ($p === false || !isset($p['scheme'], $p['host']) || isset($p['user']) || isset($p['pass']) || isset($p['query']) || isset($p['fragment'])) {
			throw new \InvalidArgumentException('URL do servidor inválida');
		}
		$scheme = strtolower($p['scheme']);
		if ($scheme !== 'https' && !($debug && $scheme === 'http')) {
			throw new \InvalidArgumentException('A URL do servidor deve ser HTTPS');
		}
		$host = $p['host'];
		// Nome DNS (letras, dígitos, hífen, ponto, underscore para nomes de serviço) ou IP literal entre colchetes/IPv4.
		$isDns = preg_match('/^(?=.{1,253}$)([A-Za-z0-9_]([A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)(\.[A-Za-z0-9_]([A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?)*$/', $host) === 1;
		$isIp = filter_var(trim($host, '[]'), FILTER_VALIDATE_IP) !== false;
		if (!$isDns && !$isIp) {
			throw new \InvalidArgumentException('Endereço do servidor inválido');
		}
		if (isset($p['port']) && ($p['port'] < 1 || $p['port'] > 65535)) {
			throw new \InvalidArgumentException('Porta inválida');
		}
		$path = rtrim($p['path'] ?? '', '/');
		if ($path !== '' && (str_contains($path, '..') || str_contains($path, '%') || str_contains($path, '//'))) {
			throw new \InvalidArgumentException('Caminho da URL inválido');
		}
		$port = isset($p['port']) ? ':' . $p['port'] : '';
		return $scheme . '://' . $host . $port . $path;
	}
}
