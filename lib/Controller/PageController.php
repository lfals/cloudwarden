<?php

declare(strict_types=1);
// SPDX-FileCopyrightText: 2026 Luis Amorim
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\Cloudwarden\Controller;

use OCA\Cloudwarden\AppInfo\Application;
use OCA\Cloudwarden\Service\ProvisioningService;
use OCA\Cloudwarden\Service\DisplayName;
use OCA\Cloudwarden\Service\QuickUnlock;
use OCA\Cloudwarden\Service\SsoService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\Services\IInitialState;
use OCP\IAppConfig;
use OCP\IRequest;
use OCP\IUserSession;
use OCP\Util;

class PageController extends Controller {
	public function __construct(
		IRequest $request,
		private IUserSession $userSession,
		private IInitialState $initialState,
		private ProvisioningService $provisioning,
		private SsoService $sso,
		private DisplayName $displayName,
		private IAppConfig $appConfig,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function index(): TemplateResponse {
		$this->provideLoginState();
		$this->provideDisplayName();
		$this->provideQuickUnlock();
		Util::addScript(Application::APP_ID, 'cloudwarden-main');
		Util::addStyle(Application::APP_ID, 'cloudwarden-main');
		$response = new TemplateResponse(Application::APP_ID, 'main');

		$response->setContentSecurityPolicy(self::contentSecurityPolicy());
		$response->addHeader('Cache-Control', 'no-store');
		return $response;
	}

	public function provideDisplayName(): void {
		$this->initialState->provideInitialState('displayName', $this->displayName->get());
	}

	public function provideQuickUnlock(): void {
		$this->initialState->provideInitialState('quickUnlock', QuickUnlock::allowed($this->appConfig));
	}

	/** Somente e-mail e estado de cadastro (nunca credenciais): vão no initial state da página do próprio usuário, que a rota já exige logado. Separado para ser testado sem o servidor. */
	public function provideLoginState(): void {
		$state = $this->sso->enabled() ? $this->sso->state()
			: ($this->provisioning->enabled() ? $this->provisioning->state() : ['email' => $this->loginEmail()]);
		$this->initialState->provideInitialState('login', $state);
	}

	/** E-mail do Nextcloud; sem ele, o UID se for um e-mail válido; senão vazio (o campo de e-mail começa em branco). */
	private function loginEmail(): string {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return '';
		}
		$email = trim((string)$user->getEMailAddress());
		if ($email !== '') {
			return $email;
		}
		$uid = $user->getUID();
		return filter_var($uid, FILTER_VALIDATE_EMAIL) !== false ? $uid : '';
	}

	/** CSP estrito: sem unsafe-eval; worker do KDF só em 'self'. Separado para ser testado sem o servidor. */
	public static function contentSecurityPolicy(): ContentSecurityPolicy {
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedWorkerSrcDomain("'self'");
		return $csp;
	}
}
