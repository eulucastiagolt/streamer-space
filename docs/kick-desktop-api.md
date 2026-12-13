# Fontes Kick no Streamer Space Desktop

Base em produção `https://streamerspace.com.br/api/v1/kick/sources`. Use `Authorization: Bearer <access_token>` da conta Streamer Space em todas as requisições. A API aceita tanto o token emitido pelo login por código quanto os JWTs do provedor legado com emissor e audiência configurados. Renove o token pelo fluxo de login da conta ao receber `401`.

## Login com Neon Auth

1. Habilite Neon Auth na branch do Postgres usada pelo site. Ative somente Google em Authentication Providers e desative e-mail/senha e outros provedores na branch. Cadastre as origens confiáveis do site e do ambiente de desenvolvimento. Se usar credenciais próprias do Google, copie para o Google Cloud a URI de redirecionamento exibida pelo Neon. O Neon retorna ao site em /api/auth/callback.
2. No servidor, defina NEON_AUTH_BASE_URL com a URL completa do Auth da branch, incluindo o caminho até /auth. Configure STREAMER_AUTH_ISSUER e STREAMER_AUTH_AUDIENCE com os valores exatos de iss e aud esperados para o JWT do Neon e STREAMER_AUTH_JWKS_URL com o endpoint de chaves públicas da mesma branch. Confirme os valores com a configuração confiável do projeto. O emissor precisa ser idêntico no site, nas funções e no Edge, inclusive a barra final.
3. Use STREAMER_ACCOUNTS_DATABASE_URL para a conexão da aplicação e STREAMER_ACCOUNTS_MIGRATION_URL para a conexão direta da mesma branch. Execute `npm run accounts:migrate` para criar as tabelas da aplicação. O Neon gerencia as tabelas de autenticação separadamente.
4. Configure `STREAMER_DEVICE_JWT_SECRET` com 32 bytes aleatórios em hexadecimal minúsculo. Use uma chave exclusiva no contexto `production` da Netlify, no escopo `Functions`, que inclui o SSR e a função Edge do YouTube. Use outra chave em `.env.local`. O aplicativo recebe o JWT de acesso, válido por 15 minutos. A sessão opaca do Neon permanece no servidor.

### Desktop 0.113.0-beta.1

Durante a transição do login, defina `STREAMER_WEB_AUTH_ISSUER` com o emissor do Neon Auth usado pelo site. As variáveis `STREAMER_AUTH_ISSUER`, `STREAMER_AUTH_AUDIENCE` e `STREAMER_AUTH_JWKS_URL` continuam a identificar o provedor dos tokens Bearer em uso pelo desktop. Defina os vínculos entre contas após confirmar a titularidade.

Para testar localmente, defina `$env:STREAMER_SPACE_ACCOUNT_DEV_ORIGIN = 'http://localhost:4321'` no PowerShell antes de iniciar o executável de debug. O build de produção usa `https://streamerspace.com.br` para a ativação. Publique e valide o site antes de habilitar a integração em uma nova versão do aplicativo.

1. Envie `POST /api/v1/account/device/start` sem corpo. Mostre `userCode` e abra `/conta/desktop/` no navegador padrão. Mantenha `deviceCode` em memória no aplicativo.
2. Após o login ou cadastro Google, confirme a conta e o código no site. Consulte `POST /api/v1/account/device/token` com `{"deviceCode":"..."}` respeitando `interval` e `expiresIn` em segundos. Aguarde em 202 e aumente o intervalo em 429 ou 503. Encerre em 403 ou 410.
3. Em 200, use `accessToken` como Bearer em `GET /api/v1/account/me`. O JWT HS256 do desktop tem emissor, audiência e tipo próprios. O identificador já inclui os vínculos da conta. Ao receber 401, inicie nova conexão.
4. O botão **Atualizar plano** repete a consulta com o mesmo token. Verifique que `account.id` permaneceu igual, que `expiresAt` está em milissegundos e que `plan` vem como `free` ou `pro` conforme o benefício vigente ou a assinatura de teste local. `name` e `plan` podem estar ausentes quando os dados correspondentes estiverem indisponíveis.

### Validação da publicação

Confirme a migração `009-desktop.sql` e as permissões de leitura e escrita da conexão da aplicação em `ss_device_codes` e `ss_device_limits`. As tabelas de perfil e limites do YouTube vêm das migrações `001` e `002`. Configure o Neon Auth de produção para aceitar `https://streamerspace.com.br` e confirme que o SSR persiste a sessão OAuth no Netlify Blobs. Quando houver benefícios, confirme também `STREAMER_BENEFITS_DATABASE_URL` e as migrações correspondentes.

Registre o ID do deploy publicado. No domínio público, confirme o retorno do Google à ativação, a aprovação, a recusa, o vencimento, o limite de tentativas e a impossibilidade de trocar o mesmo código duas vezes. Com o token emitido, consulte `/api/v1/account/me`, liste as fontes Kick e teste um canal autorizado e um sem autorização. Valide os metadados e o streaming do chat de uma live pública do YouTube. Use na validação uma conta com ID e permissões conhecidos.

### Contas anteriores

Antes de liberar o acesso, exporte os vínculos antigos e confirme a titularidade de cada nova identidade. Calcule cada ID com `createHash('sha256').update(JSON.stringify([issuer, sub])).digest('hex')` usando node:crypto. Para o Neon, sub deve corresponder ao ID do usuário retornado por get-session.

Defina STREAMER_ACCOUNT_ALIASES como um objeto JSON que mapeia o hash novo para o hash antigo, com um único destino por conta e sem encadeamento. Distribua o mesmo valor para o servidor e o Edge. Use {} para uma instalação nova. Esse mapa preserva os IDs usados por perfis, fontes e limites. Ele não importa usuários nem senhas. Sem o vínculo, o primeiro acesso pode criar um perfil separado. Não associe contas apenas pela coincidência de e-mail.

Em uma branch isolada, valide o primeiro acesso com Google, o retorno de uma conta existente, o cancelamento, o logout e a igualdade entre o ID da API e o perfil existente antes da troca em produção.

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

Configure `STREAMER_AUTH_ISSUER`, `STREAMER_AUTH_AUDIENCE` e `STREAMER_AUTH_JWKS_URL` com os valores do provedor de login. Use `KICK_CLIENT_ID` e `KICK_CLIENT_SECRET` no ambiente de execução do servidor. Configure no app Kick a entrega de eventos para `https://streamerspace.com.br/api/kick/webhook`.

O cadastro de canais passa pelas rotas autenticadas. A função agendada reprocessa alterações pendentes na Kick após uma falha transitória. Os limites por plano estão fora deste contrato.

## Captura direta

O desktop usa `GET https://streamerspace.com.br/api/v1/integrations/kick/events?channel=gaules` com o mesmo token Bearer de `GET /api/v1/account/me`. Antes da primeira consulta, cadastre e ative a fonte da conta nas operações acima. Se a ativação estiver pendente, consulte o estado da fonte até ficar ativa.

A resposta JSON tem `{ cursor, live, viewerCount, events }` e inclui até 30 eventos por lote, em ordem de recebimento no site, com até 256 KiB no total. Cada evento contém `{ id, type, payload }` e `payload.broadcaster.channel_slug`. O estado da live e a audiência vêm da API oficial da Kick. A audiência pode ser `null`.

A primeira consulta sem cursor acompanha os eventos a partir da posição atual. Em lotes vazios, a consulta aguarda até 25 segundos e devolve um cursor. Guarde o último cursor por conta e canal, inclusive ao renovar o access token. Em `410 cursor_expired`, retome sem cursor. Use o ID do evento para descartar repetições locais. Ao parar, cancele a consulta e desative a fonte com `PUT /api/v1/kick/sources/{id}`.

A rota retorna `401 authentication_required` para sessão inválida, `403 channel_forbidden` quando a conta não tem uma fonte ativa no canal e `404 channel_not_found` para canal inexistente. As respostas incluem `Cache-Control: no-store`.

A inscrição usa `chat.message.sent`, `channel.followed`, `channel.subscription.new`, `channel.subscription.renewal`, `channel.subscription.gifts` e `kicks.gifted`. [Tipos oficiais de eventos](https://github.com/KickEngineering/KickDevDocs/blob/main/events/event-types.md)
