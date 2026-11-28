<!--
  SPDX-FileCopyrightText: 2026 Luis Amorim
  SPDX-License-Identifier: AGPL-3.0-or-later
-->
# Revisão de segurança (issue 27)

Data: 2026-11-28. Revisão feita pelo próprio autor com ajuda de ferramentas automáticas.
**Não é uma auditoria externa**: o projeto continua sem revisão independente de criptografia ou de segurança.

## Método

| Verificação | Resultado |
|---|---|
| Psalm 7, `errorLevel="3"` em `lib/` (`composer psalm`) | 0 erros |
| Psalm com análise de taint (`composer psalm:taint`) | 0 achados |
| ESLint com `no-console`, `no-eval`, `no-implied-eval`, `vue/no-v-html` como erro | limpo |
| `npm run check:security` (grep de `v-html` e `console.log` em `src/`) | limpo |
| `composer audit` | sem avisos |
| `npm audit --omit=dev` | 5 avisos moderados, todos na cadeia `@nextcloud/vue → @nextcloud/files → webdav → minimatch` (ReDoS), ver "Riscos aceitos" |
| PHPUnit (96 testes) e Vitest (144) | passam |
| Leitura manual do proxy, da política de rotas, da tela de admin, do CSP, do armazenamento no navegador e da área de transferência | achados abaixo |

## Superfície e controles

| Superfície | Controle | Evidência |
|---|---|---|
| Proxy PHP → Vaultwarden | Lista de rotas por método com regex estrita (UUID), sem curingas; caminhos com `%`, `..`, `//` ou NUL são recusados | `ProxyPolicyTest` |
| | Só um destino: a URL do admin, HTTPS (HTTP só com `debug=true`), sem usuário, senha, query ou fragmento | `ProxyPolicyTest`, `SettingsControllerTest` |
| | Sem redirecionamentos, timeout de 15 s, corpo de até 1 MiB (413 acima) | `ProxyControllerTest` |
| | Cabeçalhos repassados por lista de permissão; `Cookie` e o `Authorization` do Nextcloud nunca saem; o token do Vaultwarden viaja em `X-Cloudwarden-Authorization` e é remontado só no pedido upstream | `ProxyControllerTest` |
| | Resposta sempre `application/json`, `nosniff`, `no-store`; status fora de 100–599 vira 502 | `ProxyControllerTest` |
| | 60 pedidos por minuto por usuário (`UserRateLimit`); CSRF do Nextcloud ativo | `testSecurityAttributesOnEveryAction` |
| Configuração do admin | Só administradores; exige a senha do admin de novo (`PasswordConfirmationRequired`); toda alteração gera log de auditoria com valor antigo e novo | `SettingsControllerTest` |
| CSP da página | `script-src` só com nonce, **sem `unsafe-eval` nem WASM**, `connect-src 'self'`, `worker-src 'self'` | `PageControllerTest` e o cabeçalho real conferido no Nextcloud de dev |
| Segredos no navegador | Tokens e chaves só em memória (Pinia); nada de senha mestra, token ou chave em `localStorage`/`sessionStorage`/cookies (só o identificador de dispositivo) | busca em `src/` por `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` |
| Injeção | Nenhum `v-html`, `innerHTML`, `eval` ou `new Function` em `src/` | ESLint e greps |
| Bloqueio | Prazo absoluto de 15 min, aba oculta, botão e logout; bloquear aborta login e salvamento em andamento e zera tokens | testes unitários e E2E (relógio simulado) |
| Anexos | Cinco rotas novas na allowlist, todas com UUID e id de anexo estritos (`[A-Za-z0-9]{8,64}`); o upload aceita até 32 MiB só na rota do arquivo (o resto continua em 1 MiB) e vira multipart no proxy; o download só repassa um `token` com formato de JWT (caracteres, tamanho e três partes) e devolve `application/octet-stream` + `nosniff` + `no-store`; resposta acima do limite vira 502; a chave de cada anexo é aleatória e só existe cifrada no servidor; o MAC é verificado antes de entregar o arquivo | `ProxyPolicyTest`, `ProxyControllerTest`, `attachment.spec.ts`, `session-attachments.spec.ts`, integração real, `bw` CLI e E2E |
| 2FA por e-mail / dispositivo lembrado | A rota pública `send-email-login` é a única de 2FA na allowlist (as de ligar/desligar 2FA continuam fora); o token de "lembrar" só é guardado se o usuário marcar a opção, é apagado quando o servidor o recusa e não substitui a senha mestra; erros do servidor com IP não chegam à tela | `ProxyPolicyTest`, `session.spec.ts`, `transport.spec.ts`, E2E |
| Servidor hostil | Parâmetros de KDF validados (piso e teto), EncString tipo 7 recusada antes de qualquer decifragem, chave de usuário ≠ 64 bytes recusada, MAC verificado com `crypto.subtle.verify` | `crypto.spec.ts`, `kdf` |

## Achados e correções

1. **O IP do usuário não chegava ao Vaultwarden (D24 nunca implementado). Corrigido nesta revisão.**
   O proxy só repassava os cabeçalhos da lista de permissão, então o Vaultwarden via sempre o IP do servidor Nextcloud.
   Consequência: o limite de tentativas de login (por IP) era **compartilhado por todos os usuários** do Nextcloud, e alguém errando senhas
   bloqueava o login dos demais. Agora o proxy envia `X-Real-IP` e `X-Forwarded-For` com `getRemoteAddress()` (que respeita
   `trusted_proxies`), nunca com um valor vindo do navegador, e só quando o valor é um IP válido. Testes: `ProxyControllerTest`.
   Requisito de implantação: o Vaultwarden só confia nesse cabeçalho se `IP_HEADER` o nomear (padrão `X-Real-IP`) e o Nextcloud deve ter
   `trusted_proxies` correto se estiver atrás de outro proxy.
2. **Faltava o teste do CSP exigido por D7/D23. Corrigido.** `PageController::contentSecurityPolicy()` foi extraído e `PageControllerTest` cobre
   `worker-src 'self'`, ausência de `unsafe-eval`/`unsafe-inline` em scripts e `connect-src` sem hosts externos.
3. **Status HTTP do servidor sem validação. Corrigido.** Um Vaultwarden com defeito ou hostil podia devolver um status fora do intervalo
   HTTP e provocar erro no Nextcloud; agora vira 502 (achado do Psalm, `InvalidTemplateParam`).
4. **Erro de sintaxe de atributo no `NameDialog` (introduzido em 101a18e), pego pelo ESLint e corrigido em 108a7d4.** Não era uma falha de
   segurança, mas desativava a validação visual do campo.

## Riscos aceitos e limites

- **Nextcloud ou administrador comprometido serve JavaScript malicioso e vê a senha mestra.** Vale para qualquer cliente web e não tem
  mitigação técnica completa (ver `docs/IMPLANTACAO.md`, modelo de ameaças). Um XSS em qualquer outro app do mesmo domínio compartilha a
  mesma fronteira de confiança; o CSP do Cloudwarden não protege disso.
- **O proxy usa `allow_local_address`** para alcançar um Vaultwarden em rede privada. A URL só pode ser definida por um administrador, com
  confirmação de senha e auditoria. Um administrador malicioso poderia apontá-la para um serviço interno (SSRF), mas já controla o servidor.
- **`style-src 'unsafe-inline'`** vem do padrão do Nextcloud e é necessário aos componentes do `@nextcloud/vue`; scripts continuam só com nonce.
- **Limpeza da área de transferência é best-effort.** Um único timer de 30 s (copiar de novo reinicia a contagem) e a limpeza também ocorre ao
  bloquear. Se o navegador já concedeu `clipboard-read`, o app só apaga quando o conteúdo ainda é o segredo copiado e deixa em paz o que o usuário
  copiou depois. Sem essa permissão (o padrão em muitos navegadores; o app não a pede) não há como saber o conteúdo e o app limpa mesmo assim:
  preferimos apagar algo alheio a deixar uma senha lá. Copiar ou recortar dentro da página cancela a limpeza. Pode falhar se a aba perder o foco.
- **Token de "lembrar este dispositivo" em `localStorage`.** Ao contrário dos tokens de sessão (que ficam só em memória, D11), este persiste por até 30 dias e é
  legível por qualquer JavaScript da mesma origem (inclusive um XSS em outro app do Nextcloud). O impacto é limitado: ele só dispensa o segundo fator,
  e o atacante ainda precisaria da senha mestra. É opt-in, por e-mail e por dispositivo.
- **Chaves de organização em memória e itens de organização somente leitura.** A chave privada RSA do usuário é importada como `CryptoKey` não
  exportável (os bytes em claro são zerados logo depois) e as chaves das organizações ficam só em memória e são zeradas ao bloquear. Itens de
  organização nunca são regravados: sem essa trava, editar um deles o recifraria com a chave do usuário e o tornaria ilegível para a equipe
  (`session-org.spec.ts` prova que nenhuma chamada de escrita sai).
- **Anexos passam inteiros pela memória do PHP e do navegador.** O proxy lê o corpo e a resposta de uma vez (até 32 MiB), e o navegador mantém o arquivo
  em claro em memória até entregá-lo; depois ele é zerado. Isso limita o tamanho útil (25 MB) e deixa o upload dependente de `post_max_size`.
  O arquivo baixado vai para a pasta de downloads do usuário **em claro**, fora do controle do app.
- **Chaves SSH (tipo 5) só de leitura.** A chave privada é decifrada e mantida em memória como os demais segredos (e some ao bloquear); o app a mostra
  oculta por padrão e permite copiá-la, e a copia some da área de transferência como as outras. Nenhuma escrita sai para esse tipo.
- **Chaves em memória não podem ser zeradas com garantia em JavaScript.** A mitigação é o bloqueio automático e o descarte das referências.
- **Avisos do `npm audit` (minimatch/webdav, moderados):** vêm de dependências transitivas do `@nextcloud/vue` usadas pelo seletor de arquivos
  e pelo WebDAV, que o Cloudwarden não importa. O "conserto" sugerido pelo npm é um downgrade absurdo (`@nextcloud/vue@4`), por isso não foi aplicado.
  Reavaliar a cada atualização do `@nextcloud/vue`.
- **Sem auditoria externa, sem teste de penetração e sem verificação formal da criptografia.** Os vetores de teste e a interoperabilidade
  com o Vaultwarden e o `bw` CLI mostram compatibilidade, não ausência de falhas. Não use como único repositório das suas senhas sem um backup
  independente (`docs/IMPLANTACAO.md`).
