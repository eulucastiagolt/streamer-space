# Fontes Kick no Streamer Space Desktop

Base em produção `https://streamerspace.com.br/api/v1/kick/sources`. Use `Authorization: Bearer <access_token>` da conta Streamer Space em todas as requisições. A API aceita JWT de acesso assinado em RS256 ou ES256 com o emissor confiável, a audiência da API, o identificador estável da conta (`sub`) e a expiração. Renove o token pelo fluxo de login da conta ao receber `401`.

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
