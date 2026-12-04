<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Implantação (Nextcloud 33–35)

> **Aviso:** o Cloudwarden é um projeto de código aberto e **não teve auditoria de segurança externa**. A criptografia acontece no navegador, mas quem controla o Nextcloud controla o JavaScript que a executa (ver "Modelo de ameaças"). Faça backup do cofre e use por sua conta e risco.

## Requisitos
- Nextcloud 33–35, PHP 8.3+.
- Um Vaultwarden alcançável **por HTTPS** a partir do servidor Nextcloud (conta pessoal V1, KDF PBKDF2 ou Argon2id; 2FA por app autenticador ou por e-mail, este só se o Vaultwarden tiver SMTP).
- Navegador com WebCrypto e Web Workers; o Nextcloud precisa ser servido em HTTPS (ou `localhost`) para o WebCrypto existir.

## Instalar
```bash
bash scripts/package.sh                    # gera build/cloudwarden-<versão>.tar.gz (sem metadados do macOS)
tar -xzf build/cloudwarden-*.tar.gz -C /caminho/do/nextcloud/custom_apps/
docker compose exec -u www-data nextcloud php occ app:enable cloudwarden
```
O pacote **precisa** incluir `assets/argon2.worker-*.js` (o script confere isso).

## Configurar
1. *Administração → Cloudwarden*: informe a URL HTTPS do Vaultwarden (ex.: `https://vault.example.ts.net`). A URL só é aceita se for HTTPS (HTTP só com `debug` ligado, para dev).
2. Não é preciso ligar `allow_local_remote_servers` globalmente: o proxy do app usa uma exceção só no próprio cliente HTTP, e só para a URL definida pelo admin.

## MagicDNS / Tailscale dentro do container
O container do Nextcloud muitas vezes não resolve `*.ts.net`. Teste e corrija:
```bash
docker compose exec nextcloud getent hosts vault.example.ts.net
```
Sem resposta, adicione ao serviço do Nextcloud no Compose: `dns: [100.100.100.100]` ou `extra_hosts: ["vault.example.ts.net:100.x.y.z"]`. O Vaultwarden precisa de certificado confiável para o container (o `tailscale serve` já fornece).

## Cabeçalhos do Vaultwarden
O Vaultwarden não precisa de CORS: o navegador só fala com o Nextcloud (mesma origem); o proxy do app fala com o Vaultwarden. O app envia `Bitwarden-Client-Version`; para contas V2 o servidor exige ≥ 2026.10.1 (contas V2 não são suportadas ainda: o app recusa com mensagem).

## Backup antes de escrever (Fase 2)
O app passa a **criar e editar** itens. Antes do primeiro uso de escrita, faça um export cifrado no web vault (*Ferramentas → Exportar → .json (cifrado)*) e **teste a restauração** numa instância de teste. O export "restrito à conta" depende da chave original; use a versão protegida por senha se quiser independência.

**Backup do servidor (restauração comprovada, issue 17).** O que protege o cofre é o backup do diretório de dados do Vaultwarden (`db.sqlite3`, `rsa_key.pem`, anexos), não só o export. Com o container parado, copie o volume inteiro e guarde junto o `rsa_key.pem` (sem ele os tokens existentes deixam de valer). `scripts/backup-restore-test.sh` automatiza o teste no ambiente de dev, só com Docker: grava o conteúdo **decifrado** do cofre, faz o backup frio do volume, restaura numa instância nova (outro container, outro volume, porta 8223), entra na instância restaurada e compara itens, pastas e valores. Rode-o antes do primeiro uso de escrita em produção, apontando `SRC_CONTAINER`, `SRC_VOLUME` e `SRC_URL` para o seu ambiente:

```sh
CLOUDWARDEN_EMAIL=conta@de.teste CLOUDWARDEN_PASSWORD='senha' scripts/backup-restore-test.sh
```

## IP dos usuários e limite de tentativas de login
O proxy do Cloudwarden envia o IP real do usuário ao Vaultwarden em `X-Real-IP` e `X-Forwarded-For` (vindo de `getRemoteAddress()` do Nextcloud). Sem isso o Vaultwarden só veria o IP do servidor Nextcloud e o limite de tentativas de login seria compartilhado por todos. Requisitos:
- Vaultwarden: `IP_HEADER` deve nomear um dos dois (o padrão `X-Real-IP` já serve). Se o Vaultwarden estiver atrás do seu próprio proxy reverso, ele deve repassar o cabeçalho sem sobrescrevê-lo com o IP do Nextcloud.
- Limites do Vaultwarden por IP: o `prelogin` conta no `UNAUTHENTICATED_RATELIMIT_*` (padrão: rajada de 50 e depois 1 por minuto) e o login no `LOGIN_RATELIMIT_*` (padrão: rajada de 10 e depois 1 a cada 60 s). Com o IP real repassado, cada usuário tem o seu limite; sem isso todos dividem o do servidor Nextcloud. Cada desbloqueio faz 1 `prelogin` e 1 login.
- Nextcloud: se estiver atrás de um proxy reverso, configure `trusted_proxies` (e `forwarded_for_headers`) para que `getRemoteAddress()` devolva o IP do usuário, não o do proxy.

## Anexos
O Cloudwarden baixa, envia e remove anexos (até 25 MB de arquivo em claro; 32 MiB cifrados), sempre cifrados no navegador. O proxy PHP carrega o arquivo inteiro na memória nas duas direções, então o PHP do Nextcloud precisa de `post_max_size`, `upload_max_filesize` e `memory_limit` acima de ~70 MiB (o padrão do Nextcloud já costuma passar disso) e, se houver proxy reverso na frente (nginx, Apache), `client_max_body_size`/`LimitRequestBody` de pelo menos 32 MiB. O servidor Vaultwarden limita anexos por conta (`USER_ATTACHMENT_LIMIT`) e por organização (`ORG_ATTACHMENT_LIMIT`). Anexos de itens de organização podem ser baixados, mas não enviados nem removidos (os itens são somente leitura).

## 2FA por e-mail e dispositivo lembrado
O Cloudwarden aceita o 2FA por app autenticador e por e-mail. Para o e-mail, o **Vaultwarden precisa ter SMTP configurado** (`SMTP_HOST`, `SMTP_FROM` etc.); sem isso o envio do código falha e o app mostra "Não foi possível enviar o código". A opção "Lembrar este dispositivo por 30 dias" guarda no navegador um token do Vaultwarden (provedor 5) que dispensa **só o segundo fator**, neste navegador. A senha mestra continua sendo exigida a cada desbloqueio, então o token sozinho não abre o cofre. Mesmo assim: use a opção só em dispositivos seus; o token é apagado se o servidor o recusar, e pode ser revogado no Vaultwarden (encerrar sessões/dispositivos). Duo, Yubikey e WebAuthn não são suportados; contas que só têm esses métodos recebem uma mensagem clara.

## Modelo de ameaças (resumo)
- Nextcloud/admin comprometido serve JS malicioso → vê a senha mestra. Sem mitigação técnica completa (vale para qualquer cliente web). Reduza: poucos apps, Nextcloud atualizado, acesso só pela VPN.
- XSS em **qualquer** app do mesmo domínio compartilha a mesma fronteira de confiança (o CSP do Cloudwarden não protege contra isso).
- O proxy PHP vê o hash de autenticação, os tokens e dados cifrados, nunca a senha mestra nem a chave. Não há log de corpo/cabeçalhos; tokens ficam só na memória do navegador.
- Chaves em memória não podem ser zeradas com garantia em JavaScript; mitigação: bloqueio automático (15 min), botão Bloquear e prazo de abandono no 2FA.

## Não afiliação
Compatível com o protocolo Bitwarden/Vaultwarden. **Não é afiliado à Bitwarden Inc.** e não usa sua marca.

## Cadastro integrado opcional

A opção **Criação automática de contas com o e-mail institucional do Nextcloud**
(administração do Cloudwarden) fica desligada por padrão. Ao ativá-la, o app consulta
somente a conta correspondente ao e-mail de sistema da sessão Nextcloud; o e-mail
não pode ser editado na tela de cadastro. Uma indisponibilidade do Vaultwarden
não é tratada como ausência de conta.

Pré-requisitos do operador:

- E-mails de sistema administrados (no backend local do Nextcloud,
  `allow_user_to_change_email=false`). Endereços ausentes, inválidos ou editáveis
  bloqueiam o fluxo gerenciado (a criação do cofre). Não se usa o e-mail
  adicional/preferido nem se inventa um endereço a partir do UID. O login
  convencional continua disponível nesses casos e também quando a consulta
  administrativa está indisponível: o desbloqueio de um cofre existente não
  depende da credencial administrativa.
- Vaultwarden 1.37.5, SMTP funcionando e `SIGNUPS_VERIFY=true`. Configure a
  lista de domínios permitidos conforme a política da instalação.
- Cache distribuído confiável (Redis recomendado), para reutilizar a sessão
  administrativa e limitar as tentativas de autenticação concorrentes.
- O token administrativo **original**, não seu hash Argon2id, em arquivo de
  segredo fora da raiz web, legível somente pelo processo PHP/administrador.
  Essa credencial tem poderes administrativos amplos no Vaultwarden. Habilite
  apenas se o Nextcloud e seu cache estiverem no mesmo perímetro de confiança.
  O app usa exclusivamente o login administrativo e a consulta de uma conta por
  e-mail; não oferece proxy para rotas administrativas e não entrega token,
  cookie ou resposta administrativa ao navegador.

No `config.php` do Nextcloud, acrescente os valores abaixo (exemplo; monte o
arquivo de segredo separadamente):

```php
'allow_user_to_change_email' => false,
'cloudwarden_provisioning_url' => 'https://vault.example.test',
'cloudwarden_provisioning_token_file' => '/run/secrets/cloudwarden-vaultwarden-admin',
```

A URL deve corresponder exatamente à URL normalizada salva na configuração do
Cloudwarden. Alterá-la invalida a integração até o operador ajustar o vínculo.
Não grave o token em scripts, variáveis de initial state ou relatórios.
Configure o armazenamento seguro do arquivo de segredo e restrinja o acesso
administrativo à rede confiável sempre que possível.

Na primeira visita, o usuário seleciona **Criar meu cofre**, recebe o link de
verificação nativo do Vaultwarden, copia o endereço do link para o formulário do
Cloudwarden e define uma senha mestra exclusiva, com pelo menos 16 caracteres.
A verificação continua obrigatória mesmo com o endereço institucional gerenciado.
As chaves Argon2id, simétrica e RSA são geradas no navegador. O servidor recebe
o hash de autenticação e as chaves cifradas, nunca a senha mestra em claro.
Após o registro, o app tenta desbloquear o cofre; nas próximas visitas, somente
a tela de desbloqueio é exibida. Contas convidadas mas não inicializadas também
podem ser cadastradas quando a política de domínio permitir.

A integração depende dos endpoints administrativos e de registro da versão
testada do Vaultwarden; valide-os antes de atualizar. Não altera contas ou
cofres já existentes, nem vincula automaticamente uma organização ou coleções.
Ao desativar a opção, o login convencional volta a funcionar.
