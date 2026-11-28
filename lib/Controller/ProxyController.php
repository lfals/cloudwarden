<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Controller;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\Http\Client\IClientService;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IRequest;

class ProxyController extends Controller {
	private const MAX_BODY = 1024 * 1024;

	public function __construct(
		IRequest $request,
		private IClientService $clients,
		private IAppConfig $appConfig,
		private IConfig $config,
		private ProxyPolicy $policy,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function forwardGet(string $path): DataDisplayResponse {
		return $this->forward($path);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function forwardPut(string $path): DataDisplayResponse {
		return $this->forward($path);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function forwardDelete(string $path): DataDisplayResponse {
		return $this->forward($path);
	}

	/** CSRF do Nextcloud continua ativo (requesttoken); sem log de corpo/cabeçalhos. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function forward(string $path): DataDisplayResponse {
		$method = $this->request->getMethod();
		$upstreamPath = $this->policy->resolve($method, $path);
		if ($upstreamPath === null) {
			return new DataDisplayResponse('', Http::STATUS_FORBIDDEN);
		}
		try {
			$base = $this->policy->validateBaseUrl(
				$this->appConfig->getValueString(Application::APP_ID, 'server_url', ''),
				$this->config->getSystemValueBool('debug', false),
			);
		} catch (\InvalidArgumentException) {
			return new DataDisplayResponse('', Http::STATUS_SERVICE_UNAVAILABLE);
		}

		$headers = [];
		foreach (['Content-Type', 'Bitwarden-Client-Version', 'Bitwarden-Client-Name', 'Device-Type', 'Auth-Email', ProxyPolicy::TOKEN_HEADER] as $h) {
			$v = $this->request->getHeader($h);
			if ($v !== '') {
				$headers[$h] = $v;
			}
		}
		$kind = $this->policy->kind($method, $upstreamPath);
		$isAttachment = $kind !== ProxyPolicy::KIND_JSON;
		$options = [
			'headers' => $this->policy->upstreamHeaders($headers) + $this->clientIpHeaders(),
			'allow_redirects' => false,
			'timeout' => $isAttachment ? 120 : 15,
			'nextcloud' => ['allow_local_address' => true], // só neste cliente, URL definida pelo admin (D8)
		];
		if ($method === 'POST' || $method === 'PUT') {
			$maxBody = $kind === ProxyPolicy::KIND_UPLOAD ? ProxyPolicy::MAX_ATTACHMENT_BYTES : self::MAX_BODY;
			$body = $this->readBody($maxBody);
			if ($body === false || strlen($body) > $maxBody) {
				return new DataDisplayResponse('', Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
			}
			if ($kind === ProxyPolicy::KIND_UPLOAD) {
				// O Vaultwarden espera multipart (campo `data`); o navegador manda o arquivo cifrado como corpo bruto.
				$options['headers'] = array_filter($options['headers'], static fn (string $name): bool => strtolower($name) !== 'content-type', ARRAY_FILTER_USE_KEY);
				$options['multipart'] = [['name' => 'data', 'contents' => $body, 'filename' => 'attachment']];
			} else {
				$options['body'] = $body;
			}
		}
		$query = $this->request->getParam('excludeDomains') !== null ? '?excludeDomains=true' : '';
		if ($kind === ProxyPolicy::KIND_DOWNLOAD) {
			$token = $this->request->getParam('token');
			if (!is_string($token) || !$this->policy->isDownloadToken($token)) {
				return new DataDisplayResponse('', Http::STATUS_BAD_REQUEST);
			}
			$query = '?token=' . $token;
		}
		try {
			$client = $this->clients->newClient();
			$target = $base . '/' . $upstreamPath;
			$res = match ($method) {
				'POST' => $client->post($target, $options),
				'PUT' => $client->put($target, $options),
				'DELETE' => $client->delete($target, $options),
				default => $client->get($target . $query, $options),
			};
			$status = $res->getStatusCode();
			$content = (string)$res->getBody();
		} catch (\OCP\Http\Client\LocalServerException|\Throwable $e) {
			if (method_exists($e, 'getResponse') && $e->getResponse() !== null) {
				$status = $e->getResponse()->getStatusCode();
				$content = (string)$e->getResponse()->getBody();
			} else {
				return new DataDisplayResponse('', Http::STATUS_BAD_GATEWAY);
			}
		}
		if ($kind === ProxyPolicy::KIND_DOWNLOAD && strlen($content) > ProxyPolicy::MAX_ATTACHMENT_BYTES) {
			return new DataDisplayResponse('', Http::STATUS_BAD_GATEWAY); // um servidor com defeito não pode estourar a memória do PHP
		}
		$response = new DataDisplayResponse($content, $this->validStatus($status));
		$binary = $kind === ProxyPolicy::KIND_DOWNLOAD && $status >= 200 && $status < 300;
		$response->addHeader('Content-Type', $binary ? 'application/octet-stream' : 'application/json');
		$response->addHeader('X-Content-Type-Options', 'nosniff');
		$response->addHeader('Cache-Control', 'no-store');
		return $response;
	}

	/**
	 * IP real do usuário para o Vaultwarden (D24). Sem isso ele só vê o IP do servidor Nextcloud e o limite de
	 * tentativas de login vira um só para todos: quem erra senhas bloqueia o login dos demais. O valor vem de
	 * getRemoteAddress() (que respeita `trusted_proxies`), nunca de um cabeçalho enviado pelo navegador.
	 * O Vaultwarden só confia nesse cabeçalho se `IP_HEADER` o nomear (padrão `X-Real-IP`).
	 *
	 * @return array<string, string>
	 */
	private function clientIpHeaders(): array {
		$ip = $this->request->getRemoteAddress();
		if (filter_var($ip, FILTER_VALIDATE_IP) === false) {
			return [];
		}
		return ['X-Real-IP' => $ip, 'X-Forwarded-For' => $ip];
	}

	/**
	 * Um servidor hostil ou com defeito pode devolver um status fora do intervalo HTTP; nesse caso vira 502.
	 *
	 * @return Http::STATUS_*
	 */
	private function validStatus(int $status): int {
		/** @var Http::STATUS_* $status */
		return $status >= 100 && $status <= 599 ? $status : Http::STATUS_BAD_GATEWAY;
	}

	/** Corpo bruto da requisição (o form-urlencoded do /connect/token não pode passar pelos parâmetros do IRequest). */
	protected function readBody(int $max = self::MAX_BODY): string|false {
		return file_get_contents('php://input', false, null, 0, $max + 1);
	}
}
