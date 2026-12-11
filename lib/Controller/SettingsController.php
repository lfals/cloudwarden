<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Controller;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\ProxyPolicy;
use OCA\Cloudwarden\Service\DisplayName;
use OCA\Cloudwarden\Service\QuickUnlock;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IAppConfig;
use OCP\IConfig;
use OCP\IL10N;
use OCP\IRequest;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;

/** Configuração do servidor Vaultwarden. Só administradores (sem #[NoAdminRequired]): a URL é definida pelo admin. */
class SettingsController extends Controller {
	public function __construct(
		IRequest $request,
		private IAppConfig $appConfig,
		private IConfig $config,
		private ProxyPolicy $policy,
		private LoggerInterface $logger,
		private IUserSession $userSession,
		private IL10N $l,
		private DisplayName $displayName,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/**
	 * Exige a senha do admin de novo: essa URL recebe, via proxy, o hash de autenticação de todos os usuários.
	 * Uma sessão de admin sequestrada não pode redirecioná-lo para um servidor do atacante sem a senha.
	 */
	#[PasswordConfirmationRequired]
	public function setServerUrl(string $url): DataResponse {
		$url = trim($url);
		$old = $this->appConfig->getValueString(Application::APP_ID, 'server_url', '');
		if ($url === '') { // limpar a configuração
			$this->appConfig->deleteKey(Application::APP_ID, 'server_url');
			$this->audit($old, '');
			return new DataResponse(['serverUrl' => '']);
		}
		try {
			$clean = $this->policy->validateBaseUrl($url, $this->config->getSystemValueBool('debug', false));
		} catch (\InvalidArgumentException $e) {
			return new DataResponse(['message' => $this->translate($e->getMessage())], Http::STATUS_BAD_REQUEST);
		}
		$this->appConfig->setValueString(Application::APP_ID, 'server_url', $clean);
		$this->audit($old, $clean);
		return new DataResponse(['serverUrl' => $clean]);
	}

	/** Instance-wide presentation setting; admin and CSRF checks are enforced by AppFramework. */
	#[PasswordConfirmationRequired]
	public function setDisplayName(string $name): DataResponse {
		try {
			$name = $this->displayName->save($name);
		} catch (\InvalidArgumentException) {
			return new DataResponse([], Http::STATUS_BAD_REQUEST);
		}
		return new DataResponse(['displayName' => $name]);
	}

	/** Instance policy: browsers erase their quick unlock records the next time they open the app with it off. */
	#[PasswordConfirmationRequired]
	public function setQuickUnlock(bool $enabled): DataResponse {
		$this->appConfig->setValueBool(Application::APP_ID, QuickUnlock::CONFIG_KEY, $enabled);
		return new DataResponse(['enabled' => $enabled]);
	}

	/** Translates the ProxyPolicy validation messages (English source) for the admin UI. */
	private function translate(string $message): string {
		return match ($message) {
			'Invalid server URL' => $this->l->t('Invalid server URL'),
			'The server URL must use HTTPS' => $this->l->t('The server URL must use HTTPS'),
			'Invalid server address' => $this->l->t('Invalid server address'),
			'Invalid port' => $this->l->t('Invalid port'),
			'Invalid URL path' => $this->l->t('Invalid URL path'),
			default => $message,
		};
	}

	private function audit(string $old, string $new): void {
		$this->logger->warning('Cloudwarden: Vaultwarden server URL changed', [
			'app' => Application::APP_ID,
			'user' => $this->userSession->getUser()?->getUID() ?? 'unknown',
			'old' => $old,
			'new' => $new,
		]);
	}
}
