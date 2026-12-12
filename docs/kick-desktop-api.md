# Fontes Kick no Streamer Space Desktop

Base em produção `https://streamerspace.com.br/api/v1/kick/sources`. Use `Authorization: Bearer <access_token>` da conta Streamer Space em todas as requisições. A API aceita JWT de acesso assinado em RS256 ou ES256 com o emissor confiável, a audiência da API, o identificador estável da conta (`sub`) e a expiração. Renove o token pelo fluxo de login da conta ao receber `401`.

## Login na versão 1.0.0

O provedor escolhido é Auth0 Universal Login no plano Free B2C. Use o mesmo tenant e a mesma conexão de login no site e no desktop, com um cliente OAuth separado para cada um. A API identifica a conta pelo par `iss` e `sub`. Defina um emissor canônico antes do teste real, pois trocar o domínio do emissor depois muda a identificação usada para localizar as fontes. [Preços do Auth0](https://auth0.com/pricing)

1. Registre uma API RS256 com o identificador `https://streamerspace.com.br/api`, sem barra final. Restrinja o acesso delegado aos clientes do Streamer Space e deixe a emissão para aplicações sem usuário desabilitada nessa audiência. Habilite `Allow Offline Access`. [Configurações da API](https://auth0.com/docs/get-started/apis/api-settings) · [Políticas de acesso](https://auth0.com/docs/get-started/apis/api-access-policies-for-applications)
2. Registre `Streamer Space Desktop` como aplicação Native pública. Habilite Authorization Code. O URI é `br.com.streamerspace.desktop://oauth/callback`. Valide a abertura do app a partir do navegador em cada pacote distribuído. Registre `Streamer Space Web` como Regular Web Application, com o callback exato `https://streamerspace.com.br/api/auth/callback`, sem barra final. Use Client Secret (Post) e configure `STREAMER_AUTH_WEB_CLIENT_ID` e `STREAMER_AUTH_WEB_CLIENT_SECRET` no servidor do site. [Configurações de aplicações](https://auth0.com/docs/get-started/applications/application-settings)
3. Configure `STREAMER_AUTH_ISSUER` e `STREAMER_AUTH_JWKS_URL` com `issuer` e `jwks_uri` publicados em `/.well-known/openid-configuration`. Defina `STREAMER_AUTH_AUDIENCE` com o identificador da API. Use a mesma audiência e o mesmo emissor na configuração do desktop. O `client_id` nativo e o callback também fazem parte da configuração pública do app. [Configuração OpenID Connect](https://github.com/auth0/docs/blob/master/articles/tokens/guides/locate-jwks.md)

### Etapas no desktop

1. Descubra `authorization_endpoint` e `token_endpoint` a partir do emissor confiável. Abra a autorização no navegador do sistema. Envie `response_type=code`, o `client_id` nativo, o `redirect_uri` registrado, `audience`, `scope=openid profile offline_access`, `state` e `nonce` aleatórios e `code_challenge` com método `S256`.
2. No retorno, confira `state` e troque o código no `token_endpoint` com `grant_type=authorization_code`, `client_id`, `code`, `redirect_uri` e `code_verifier`. O cliente nativo é público. Se usar o ID token para identificar ou exibir a conta no app, valide assinatura, emissor, audiência do cliente, expiração e `nonce`.
3. Envie o `access_token` como Bearer para `GET /api/v1/account/me` antes de iniciar o servidor local. A resposta contém `account.id` e `account.expiresAt` em milissegundos desde a época Unix. Nesta primeira etapa o aplicativo exige login em cada abertura e mantém a autorização de uso local até encerrar o processo.
4. Para consumir as rotas de fontes, use um access token válido da conta. Quando a integração de fontes ao cliente Native for implementada, guarde o cursor por conta e interrompa o polling ao trocar de sessão. A operação de parar uma fonte usa `PUT /{id}` com `{"active":false}`. [Authorization Code com PKCE](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow-with-pkce) · [OAuth para aplicações nativas](https://www.rfc-editor.org/rfc/rfc8252.html)

## Operações

| Método e rota relativa à base | Corpo | Resposta |
| --- | --- | --- |
| `GET /` | | `200` e `{"sources":[...]}`. |
| `POST /` | `{"channel":"gaules"}` ou `{"channel":"https://kick.com/gaules"}` | `200` e a fonte. Uma nova fonte começa parada. Um cadastro repetido devolve a fonte existente. |
| `PUT /{id}` | `{"active":true}` ou `{"active":false}` | `200` e a fonte. `202` indica que a inscrição está sendo atualizada. Pode repetir a mesma operação. |
| `DELETE /{id}` | | `204`. `202` devolve `{"status":"removing"}` quando há limpeza pendente na Kick. A fonte sai da lista e a entrega à conta termina quando o pedido de remoção é registrado. |
| `GET /{id}/events?cursor=…` | | `200` e `{"cursor":"…","events":[...]}`, inclusive quando o lote está vazio. O parâmetro `cursor` é opcional. |

Uma fonte tem `id` (string com o ID público do canal na Kick), `channel` (nome do canal) e `status`. Os estados são `stopped`, `activating`, `active` e `error`. No estado `error`, a fonte inclui `error` com o código da falha. A ativação verifica se a Kick aceita a inscrição. A primeira fonte ativa cria ou recupera a inscrição oficial. A última fonte ativa parada ou removida encerra a inscrição.

## Mensagens e reconexão

Cada mensagem tem `eventId` (ID do evento Kick), `id` (ID da mensagem), `author` e `body`. Guarde o cursor por conta e fonte após processar o lote e envie o mesmo valor, codificado na URL, na consulta seguinte. Use `eventId` para tornar o processamento local idempotente caso uma resposta precise ser lida novamente. Cada lote retorna até 50 mensagens.

Após desconexão, continue com o último cursor. A API oferece até dois minutos de retomada e até 250 mensagens por canal. Se o cursor expirar ou a fonte for reativada, reinicie sem cursor para ler as mensagens ainda disponíveis da ativação corrente. Descarte o cursor quando a conta trocar ou a fonte sair da lista.

## Erros

Os erros retornam `{"error":{"code":"..."}}`. Em falhas transitórias, repita a operação com intervalo crescente.

| HTTP | Código | Ação |
| --- | --- | --- |
| 400 | `invalid_channel`, `invalid_state`, `invalid_cursor` | Corrigir a entrada. |
| 401 | `authentication_required` | Renovar o token da conta. |
| 404 | `source_not_found` | Atualizar a lista. Ao repetir uma remoção, a fonte já está ausente. |
| 409 | `source_inactive` | Consultar a lista e aguardar a ativação. |
| 410 | `cursor_expired` | Consultar sem cursor. |
| 422 | `channel_unavailable` | Conferir se o canal existe e se a Kick aceita a inscrição. |
| 503 | `auth_unavailable`, `kick_unavailable`, `service_unavailable` | Tentar novamente. Uma remoção pode revogar o acesso enquanto a limpeza remota estiver pendente. |

## Configuração do serviço

Configure `STREAMER_AUTH_ISSUER`, `STREAMER_AUTH_AUDIENCE` e `STREAMER_AUTH_JWKS_URL` com os valores do provedor de login. A audiência deve identificar a API do Streamer Space. Use `KICK_CLIENT_ID` e `KICK_CLIENT_SECRET` no ambiente de execução do servidor. Configure no app Kick a entrega de eventos para `https://streamerspace.com.br/api/kick/webhook`.

O cadastro de canais passa pelas rotas autenticadas. A função agendada reprocessa alterações pendentes na Kick após uma falha transitória. Os limites por plano estão fora deste contrato.

## Captura direta

O desktop usa `GET https://streamerspace.com.br/api/v1/integrations/kick/events?channel=gaules` com o mesmo token Bearer de `GET /api/v1/account/me`. Antes da primeira consulta, cadastre e ative a fonte da conta nas operações acima. Se a ativação estiver pendente, consulte o estado da fonte até ficar ativa.

A resposta JSON tem `{ cursor, live, viewerCount, events }` e inclui até 30 eventos por lote, em ordem de recebimento no site, com até 256 KiB no total. Cada evento contém `{ id, type, payload }` e `payload.broadcaster.channel_slug`. O estado da live e a audiência vêm da API oficial da Kick. A audiência pode ser `null`.

A primeira consulta sem cursor acompanha os eventos a partir da posição atual. Em lotes vazios, a consulta aguarda até 25 segundos e devolve um cursor. Guarde o último cursor por conta e canal, inclusive ao renovar o access token. Em `410 cursor_expired`, retome sem cursor. Use o ID do evento para descartar repetições locais. Ao parar, cancele a consulta e desative a fonte com `PUT /api/v1/kick/sources/{id}`.

A rota retorna `401 authentication_required` para sessão inválida, `403 channel_forbidden` quando a conta não tem uma fonte ativa no canal e `404 channel_not_found` para canal inexistente. As respostas incluem `Cache-Control: no-store`.

A inscrição usa `chat.message.sent`, `channel.followed`, `channel.subscription.new`, `channel.subscription.renewal`, `channel.subscription.gifts` e `kicks.gifted`. [Tipos oficiais de eventos](https://github.com/KickEngineering/KickDevDocs/blob/main/events/event-types.md)
