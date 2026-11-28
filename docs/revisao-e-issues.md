# Revisão do plano do `cofre` e desmembramento em issues

Rodada 1: Opus 7,5 · GPT Sol 6,5 · Gemini 7,5. Rodada 2: Opus 7,5 · GPT Sol 7,5 · Gemini 8,0 (ajustes D20–D27 abaixo).

## A. Correções aplicadas ao plano (decisões)

| # | Decisão | Origem |
|---|---|---|
| D1 | **HKDF-Expand puro** sobre HMAC-SHA256 (não usar `HKDF` do WebCrypto, que faz Extract+Expand). Em §5 trocar "HKDF" por "HMAC + Expand próprio". | Gemini, GPT |
| D2 | Login: `client_id=web`, `Bitwarden-Client-Name: web`, `deviceType` coerente no body e no header; `Auth-Email` = base64url sem padding do e-mail normalizado; **`connector` removido**. | Opus, Gemini |
| D3 | Argon2id: salt = 32 bytes binários de SHA-256(email normalizado); `kdfMemory` MiB × 1024 → KiB; versão 0x13; rodar em Web Worker. | todos |
| D4 | **Piso de KDF** (rejeitar PBKDF2 < 100k, Argon2 m < 16 MiB / t < 2 / p < 1; avisar abaixo de 600k). | Opus |
| D5 | Tipo 7 detectado **já na resposta de `/identity/connect/token`** (`Key`/`PrivateKey`), não só no sync. Suporte inicial: contas pessoais V1; escrita bloqueada se a conta for incompatível. | GPT, Gemini |
| D6 | Fixar versão real do Vaultwarden do Magi e validar a regra de `Bitwarden-Client-Version`: a tag `1.37.5` do dev pode não ter a checagem que existe em `main`. | GPT |
| D7 | CSP: usar `OCP\AppFramework\Http\ContentSecurityPolicy` (não `EmptyContentSecurityPolicy`). Contradição WASM resolvida: começar com `@noble/hashes` (sem WASM); `hash-wasm` + `allowEvalWasm()` só se o desempenho exigir. Teste de CSP proíbe o token exato `'unsafe-eval'`, não substring. | Gemini, Opus |
| D8 | (ajustado por D20) **Sem `allow_local_remote_servers` global.** Usar a opção por requisição (`nextcloud.allow_local_address`) só no `VaultwardenClient`, com a URL do admin. Passo 5 do checklist vira "só dev". | Opus, GPT |
| D9 | URL do servidor **só pelo admin** (`IAppConfig`); e-mail e preferências por usuário. Corrigir §3.1. | todos |
| D10 | (ajustado por D20/D24) Proxy: destino HTTPS único; allowlist **por método + regex estrita** (UUID), sem wildcard; normalizar path; `allow_redirects=false`; `Cache-Control: no-store`; limite de corpo; allowlist de cabeçalhos repassados; **descartar `X-Forwarded-For` do cliente** (usar `getRemoteAddress()` e `#[UserRateLimit]`). Fase 1 libera só prelogin, token, refresh e sync (`revision-date` só com consumidor, D24). | todos |
| D11 | **Política de tokens do MVP:** access/refresh só em memória (Pinia); recarregar a aba exige novo login. Revisar depois. Corrigir §4: o CSP do `cofre` **não** protege contra XSS de outro app na mesma origem (todos os apps do Nextcloud compartilham a mesma fronteira de confiança). | Opus, Gemini |
| D12 | (ajustado por D20) Dev: Vaultwarden na **mesma rede Docker** do Nextcloud (`http://vw-dev`), Nextcloud de dev em HTTPS ou `localhost` (`crypto.subtle` exige contexto seguro); sem symlink do host (clonar em `apps-extra` ou volume). | todos |
| D13 | Matriz de CI: NC 35 exige PHP 8.3+; excluir PHP 8.2 de NC 35. | GPT, Gemini |
| D14 | Escrita: enviar `lastKnownRevisionDate`; tratar conflito com re-sync; preservar `reprompt`, `organizationId`, `collectionIds` etc.; tipos de cipher desconhecidos (ex.: 5 = SSH key) somente leitura; itens de org na Fase 1 aparecem como "indisponível". RSA tipos 3 e 4 na Fase 4; anexo é buffer binário (`type|iv|mac|ct`) com streaming no proxy. | todos |
| D15 | Testar **restauração** de backup antes da 1ª escrita; export cifrado tem cobertura parcial. | GPT |
| D16 | Cortes de escopo: remover `DirectTransport` do MVP; Fase 6 vira "ideias futuras"; App Store sai da Fase 3 (só após uso real) e exige aviso de "sem auditoria externa"; Fase 3 reestimada para 5–6 semanas; Fase 0 reduzida para ~1 semana. | Gemini, Opus |
| D17 | Licença: dizer "reimplementação independente" (não "clean-room"); SPDX `GPL-3.0-only` p/ vetores; excluir `test-vectors/` do pacote da App Store; confirmar licença dos vetores no commit fixado; **não ler/copiar o DerFips** (sem LICENSE). Aviso de não afiliação à Bitwarden. | Gemini, GPT |
| D18 | Checklist da semana 2 realista: dia 5 termina em proxy + `curl` de prelogin pelo PHP; "N itens sincronizados" vira marco da Fase 1. | Opus, Gemini |
| D19 | (ajustado por D22) Detalhes: `crypto.subtle.verify` para MAC; user key legada tipo 0 usa a master key de 32 B direta; Steam TOTP fora do MVP; clipboard best-effort; bloquear cofre ao sair do Nextcloud; parsear JSON tolerando PascalCase/camelCase; (substituído por D22: 2FA por e-mail e `twoFactorRemember` ficam no backlog); `scripts` no `package.json`. | todos |
| D20 | **HTTPS × dev:** `http://` só aceito quando o Nextcloud estiver em `debug=true` (aviso na UI); produção exige HTTPS. O Vaultwarden de dev publica também uma porta em `localhost` para o web vault do navegador, com `DOMAIN` igual a essa URL; o Nextcloud fala por `vw-dev`. Registrar o duplo acesso na issue 3. Prelogin validado **pelo `ProxyController`**, com `allow_local_remote_servers` desligado também em dev (remove o passo 5). Opção por requisição aninhada: `['nextcloud'=>['allow_local_address'=>true]]`. | Opus, GPT, Gemini |
| D21 | **Token do Vaultwarden não vai em `Authorization`** (o Nextcloud tentaria usá-lo como o dele): front envia `X-Cofre-Authorization`; o proxy remonta `Authorization` só no pedido upstream; corpo repassado bruto (form-urlencoded do token). | Opus |
| D22 | **2FA na Fase 1 = só TOTP.** E-mail 2FA (`send-email-login`) e `twoFactorRemember` vão para o backlog (evita nova credencial persistente e contradição com D11). | todos |
| D23 | CSP inclui `worker-src 'self'` (Web Worker do Argon2id), com teste. `deviceIdentifier` estável já no primeiro login (issue 7). | Opus, Gemini |
| D24 | Proxy: cada issue de escrita libera suas rotas (`/api/ciphers`, `/api/folders`) com PHPUnit. `X-Forwarded-For`: o proxy define a partir de `getRemoteAddress()` e exige `trusted_proxies`. `revision-date` só entra se houver consumidor. | Opus, Gemini |
| D25 | Edição: manter a revisão original do item, testar rejeição concorrente e mostrar a versão atual após o re-sync (a checagem do Vaultwarden 1.37.5 é tolerante). | GPT |
| D26 | Validação de V2 com fixtures: erro de versão (`invalid_client_version`) **e** token com tipo 7; user key decifrada ≠ 64 B é rejeitada; teto de parâmetros KDF; checar o PHP mínimo do NC 35 nas release notes. Itens com `deletedDate` ocultos da lista até a lixeira. | GPT, Opus |
| D27 | CI inclui os greps de segurança (`v-html`, `console.log` em `src/crypto`); fixar test vectors com SPDX e licença confirmada. | Opus, Gemini |

## B. Issues (revisadas na rodada 2; fatias verticais, em ordem)

**Fase 0 / 0b: fundação**
1. Estudo curto das referências (Warden + Vaultwarden/SDK; sem DerFips) em `docs/estudo-referencias.md`.
2. Repositório: identidade do Luis, DCO, AGPL-3.0-or-later, `REUSE.toml`, aviso de não afiliação.
3. Dev em Docker (D12/D20): Nextcloud + Vaultwarden na mesma rede, porta `localhost` para o web vault, volumes dedicados. Aceite: `getent hosts` e `curl` de prelogin direto de dentro do container do Nextcloud (a validação via `ProxyController` é da issue 7). (2)
4. Esqueleto do app (`info.xml` NC 33–35, Vite, `@nextcloud/vue` 9, Pinia, scripts npm), página vazia no menu. (3)
5. CI: lint, Vitest, PHPUnit, matriz sem NC35×PHP8.2, greps de segurança (D27). (4)
6. Fixar versão do Vaultwarden do Magi e confirmar regra de `Bitwarden-Client-Version` (D6/D26); decide a conta de teste. (3)
7. **Fatia 1 ponta a ponta (PBKDF2, sem 2FA):** config de admin (URL, D9/D20) + `ProxyController` mínimo (prelogin, token, sync; D10/D21) + CSP (D7/D23) + `crypto/kdf.ts`/`encString.ts`/`symmetric.ts` com test vectors + login e tela de desbloqueio que mostra "N itens sincronizados" (D18). Aceite: PHPUnit do proxy; teste de CSP; fixtures de erro de versão e tipo 7 (D26). (4, 5, 6)

**Fase 1: leitura**
8. Argon2id em Web Worker (`@noble/hashes`), piso e teto de KDF (D3/D4/D26). (7)
9. 2FA TOTP e refresh token, (D22). (7)
10. Sync completo e decifragem: login, nota, cartão, identidade, `cipher.key`; org/tipos desconhecidos "indisponíveis"; lixeira oculta. (7)
11. Lista com busca e filtro por tipo/pasta. (10)
12. Detalhe dos 4 tipos + copiar com limpeza best-effort. (11)
13. TOTP de itens com contagem regressiva (Steam fora). (12)
14. Auto-lock (inatividade, aba oculta, botão, logout do Nextcloud). (7, 11)
15. **Marco Fase 1:** interop contra Vaultwarden real com ambos os KDFs, 2FA, refresh, TOTP e auto-lock; reestimar. (8, 9, 12, 13, 14)
16. **Implantação no Magi:** tarball sem `test-vectors/`, instalar no NC 35, URL HTTPS do vault (obrigatório em produção, D20), MagicDNS no container, README com modelo de ameaças. (15)

**Fase 2: escrita**
17. Backup + teste de restauração (D15). (15)
18. Criar item (UI + rota no proxy + ida e volta, `cipher.key`). (17)
19. Editar com revisão e tratamento de conflito (D14/D25); UI + rota + ida e volta. (18)
20. Lixeira, restaurar, excluir, favoritos; UI + rotas. (19)
21. Gerador de senha/frase. (12)
22. Interop de escrita com cliente oficial e `bw` CLI. (19, 20)

**Fase 3: qualidade**
23. Pastas (CRUD; UI + rotas). (20) 24. i18n pt_BR/en. (15) 25. Acessibilidade. (15) 26. E2E Playwright. (15) 27. Psalm 3+ e revisão de segurança, com aviso de ausência de auditoria externa. (22, 23)

**Backlog (sem prazo):** 2FA por e-mail e `twoFactorRemember`; Fase 4 organizações (RSA 3/4); Fase 5 anexos; V2/COSE; App Store; Fase 6 como ideias futuras.
