<img src="assets/icon.svg" width="64" height="64" alt="">

# Cloudwarden

**O seu cofre Vaultwarden, dentro do Nextcloud.** O Cloudwarden é um app do Nextcloud que abre um cofre [Vaultwarden](https://github.com/dani-garcia/vaultwarden)
(compatível com o Bitwarden) no navegador, com criptografia de ponta a ponta: a senha mestra e as chaves nunca saem do navegador.

*[Read in English](README.md)*

> O Cloudwarden é um projeto de código aberto independente. **Não é afiliado à Bitwarden Inc.** e não usa sua marca.
> Ele **ainda não passou por auditoria de segurança externa**. Leia [Segurança](#segurança) antes de confiar suas senhas a ele.

## Capturas de tela

<a href="docs/screenshots/vault.png"><img src="docs/screenshots/vault.png" width="400" alt="Lista do cofre com um login aberto"></a>
<a href="docs/screenshots/edit-item.png"><img src="docs/screenshots/edit-item.png" width="400" alt="Edição de um login"></a>
<a href="docs/screenshots/generator.png"><img src="docs/screenshots/generator.png" width="400" alt="Gerador de senhas"></a>
<a href="docs/screenshots/unlock.png"><img src="docs/screenshots/unlock.png" width="400" alt="Tela de desbloqueio"></a>
<a href="docs/screenshots/admin-settings.png"><img src="docs/screenshots/admin-settings.png" width="400" alt="Configurações do administrador"></a>

## Recursos

- Login com contas PBKDF2 ou Argon2id, verificação em duas etapas por app autenticador ou código por e-mail, e a opção de lembrar o dispositivo.
- Busca e filtros por logins, notas, cartões, identidades, pastas, favoritos e lixeira. Copiar qualquer valor, com a área de transferência limpa após 30 segundos.
- Códigos TOTP com contagem regressiva, gerador de senhas e frases, bloqueio automático após 15 minutos de inatividade.
- Desbloqueio rápido opcional com Touch ID, Windows Hello ou chave de segurança (passkey com WebAuthn PRF), desligado por padrão e por dispositivo. Veja [`docs/quick-unlock.md`](docs/quick-unlock.md) (em inglês).
- Criar, editar, mover para a lixeira, restaurar e excluir itens e pastas. O que o app não edita (tipos de campo personalizado, regras de correspondência de URL, pedir senha de novo, histórico de senhas) é preservado.
- Anexos: enviar, baixar e remover, sempre cifrados no navegador.
- Leitura de itens e coleções de **organizações** e de **chaves SSH** (somente leitura).
- Interface em inglês (idioma padrão) e português (Brasil). Acessibilidade conferida com axe (WCAG 2.2 AA).

Ainda não suportados: contas com o formato de criptografia V2 (COSE), verificação em duas etapas por Duo, YubiKey ou WebAuthn, edição de itens de
organização e os tipos de item mais novos (conta bancária, carteira de motorista, passaporte).

## Como funciona

```
Navegador ──(mesma origem)──▶ proxy PHP do Nextcloud ──(HTTPS)──▶ Vaultwarden
 │                             repassa dados cifrados e
 └ toda a criptografia         credenciais de autenticação
   acontece aqui               (nunca vê a senha mestra nem as chaves)
```

O navegador deriva as chaves e cifra e decifra tudo. O app do Nextcloud só repassa pedidos ao endereço do Vaultwarden definido pelo administrador, por uma lista
estrita de rotas. Tokens e chaves ficam na memória do navegador e somem quando o cofre bloqueia; o desbloqueio rápido opcional guarda uma cópia cifrada que só a sua passkey abre.

## Requisitos

- Nextcloud 33–35 e PHP 8.3+, servido por HTTPS (o navegador precisa do WebCrypto).
- Um Vaultwarden alcançável por HTTPS a partir do servidor Nextcloud. Testado com o Vaultwarden 1.37.
- Navegador com WebCrypto e Web Workers.

## Instalação

Baixe `cloudwarden-<versão>.tar.gz` e `SHA256SUMS` da [última release](https://github.com/lfals/cloudwarden/releases/latest), confira e instale:

```bash
sha256sum -c SHA256SUMS                    # ou: shasum -a 256 -c SHA256SUMS
tar -xzf cloudwarden-*.tar.gz -C /caminho/do/nextcloud/custom_apps/
php occ app:enable cloudwarden
```

Ou gere a partir do código-fonte (Node 24+):

```bash
npm install
bash scripts/package.sh                    # gera build/cloudwarden-<versão>.tar.gz
```

Depois de trocar a pasta do app por uma versão mais nova, rode `php occ upgrade`.

Depois, como administrador, abra *Administração → Cloudwarden* e informe o endereço HTTPS do seu Vaultwarden. Faça backup dos dados do Vaultwarden **antes** de usar os
recursos de escrita. O guia completo (rede, limites de taxa, IP do usuário, SMTP, backups) está em [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) (em inglês). Para ativar o SSO, veja [`docs/SSO.md`](docs/SSO.md) (em inglês).

## Segurança

- Reimplementação independente do protocolo de cliente do Bitwarden: nenhum código foi copiado de outros clientes. O comportamento foi conferido contra um
  Vaultwarden real e contra o `bw` CLI oficial (edições alternadas, anexos, backup e restauração).
- Modelo de ameaças, o que foi revisado e os riscos aceitos: [`docs/security-review.md`](docs/security-review.md) (em inglês).
- **Sem auditoria externa.** Quem controla o servidor Nextcloud controla o JavaScript que executa a criptografia, então isto não protege contra um Nextcloud
  comprometido. Mantenha seus próprios backups do cofre.
- Achou uma vulnerabilidade? Siga o [`SECURITY.md`](SECURITY.md) em vez de abrir uma issue pública.

## Desenvolvimento

```bash
npm install && npm test                      # testes unitários (Vitest)
composer install && vendor/bin/phpunit      # testes PHP
docker compose -f dev/compose.yaml up -d    # Nextcloud (8180), Vaultwarden (8222) e um servidor de e-mail de teste (8025)
npm run e2e:setup                           # contas de teste e dados de exemplo
```

| Comando | O que cobre |
|---|---|
| `npm test` | criptografia, sessão, transporte do proxy, i18n |
| `npm run lint`, `npm run typecheck`, `npm run l10n:check`, `npm run check:security` | ESLint, TypeScript, traduções completas, sem `v-html` / `console.log` em `src/` |
| `vendor/bin/phpunit`, `composer psalm`, `composer psalm:taint` | proxy PHP, política de rotas, configuração do admin, análise estática |
| `CLOUDWARDEN_E2E_CHANNEL=chrome npm run e2e` | Playwright em navegador real (logins, duas etapas, TOTP, auto-lock, CRUD, anexos, organizações, axe) |
| `CLOUDWARDEN_INTEGRATION=1 CLOUDWARDEN_EMAIL=… CLOUDWARDEN_PASSWORD=… npx vitest run tests/integration` | interop de escrita e de organização contra um Vaultwarden real |
| `scripts/interop-bw.sh` | edições alternadas entre o app e o `bw` CLI oficial |
| `scripts/backup-restore-test.sh` | backup frio e restauração comprovada |

Tudo roda em containers; nada precisa ser instalado no host. Mais: [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/api-notes.md`](docs/api-notes.md)
(API do Vaultwarden observada), [`docs/accessibility.md`](docs/accessibility.md), [`docs/interop-report-phase1.md`](docs/interop-report-phase1.md).

## Licença

[AGPL-3.0-or-later](LICENSES/AGPL-3.0-or-later.txt). O material de terceiros está em [`docs/THIRD-PARTY.md`](docs/THIRD-PARTY.md).
Contribuições são aceitas sob o [Developer Certificate of Origin](https://developercertificate.org/) (`git commit -s`).
