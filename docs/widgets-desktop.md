# Integração das overlays no desktop

Para o desktop 1.163.0 e cenas em HTML nativo, siga o [contrato de homologação ss-html-v1](html-desktop.md).

Implemente no Streamer Space Desktop uma opção experimental **Copiar link para outro computador** na tela de overlays. Preserve a cópia local e as fontes já configuradas. O usuário deve poder colar o mesmo link no OBS e no LIVE Studio sem abrir o terminal.

## Contrato confirmado para a faixa do desktop 1.161.0

Use o [ambiente isolado](overlays-piloto-local.md) e a origem HTTPS `https://live.streamerspace.com.br` com resolução local e certificado de homologação somente no publicador. O login do piloto usa a porta 14321. Não envie credenciais do piloto à Netlify. Mantenha a função experimental. O receptor público já está implantado em widgets.streamerspace.com.br.

Todas as operações abaixo usam `Authorization: Bearer <JWT do dispositivo>`, sem corpo. A API aceita a origem HTTPS acima ou ausência de Origin no cliente nativo. A sinalização WebSocket exige a origem exata do publicador.

1. Use `PUT /api/v1/overlays/links/by-slot/ticker` para a faixa independente da conta. Para cada instância adicional use `widget-<uuid-local-minúsculo>` no lugar de `ticker`. Preserve essa escolha entre reinícios. O nome antigo da rota `/links/by-slot/...` também funciona. Nunca use chat-principal para a faixa.
2. Na criação, o PUT retorna 201. Em chamadas seguintes retorna 200 com a mesma sala. Exemplo fictício `{"id":"00000000-0000-4000-8000-000000000001","slot":"ticker","active":true}`. Com active falso, aguarde reativação explícita. A associação é por conta e slot. O servidor não conhece a composição local, por isso o aplicativo deve validar a seleção e a propriedade local.
3. Use `POST /api/v1/overlays/{id}/publisher` com o UUID da sala. A resposta é `{"ticket":"<64 hex minúsculos>.<64 hex minúsculos>","expiresIn":60}`. Abra `wss://streamer-space-signaling.lucas02007.workers.dev/rooms/{id}/signal` com Origin `https://live.streamerspace.com.br` e subprotocolos `["ss-v1",ticket]`. Exija ss-v1. Não envie auth. Cada tentativa consome um ticket. Somente a fonte usa a origem widgets. Não distribua segredos do Worker, contas de teste ou certificados.
4. Após ready com iceServers vazio, envie `{"type":"source"}`. Valide `{"type":"source","source":"<ID>"}` com `^[A-Za-z0-9_-]{22}$`. Só então copie `https://widgets.streamerspace.com.br/ID`. Nunca registre links, tickets ou mensagens. Use peer, offer, answer, ice-candidate e left com peerId e sessionId como no [chat](overlays-worker.md). Sem STUN ou TURN no piloto, a conexão direta depende da rede.
5. Abra um DataChannel confiável e ordenado `ss-ticker-v1` por fonte. Envie o estado completo ao abrir e após cada alteração. Exemplo `{"message":"Olá","direction":"right","speed":"100","size":"32","background":"0"}`. Todos os valores são strings. Limite a 60000 bytes UTF-8. Veja os campos em `overlay-lab/pilot/visual.mjs`. O HTML exibe texto literal, altura de 80 px e fonte de 10 a 64 px. A velocidade vai de 10 a 600 px/s. Use left, right ou fixed.
6. Reutilize o publicador ativo ao copiar. Cada sala comporta um publicador e oito fontes. Em disputa, a segunda conexão recebe 409. Envie `{"type":"heartbeat"}` a cada 5 segundos. Se faltar lease por 35 segundos ou ocorrer queda, encerre os pares e reconecte com espera progressiva. Renove no minuto 14 da sessão de 15 minutos. Obtenha outro ticket, feche o socket anterior e publique na mesma sala. O receptor tenta novamente em 503 enquanto o aplicativo está ausente. Preserve o ID ao fechar ou reiniciar.
7. Para revogar use `DELETE /api/v1/overlays/links/{id}/credential` (204). Para regenerar ou reativar explicitamente use `POST /api/v1/overlays/links/{id}/credential` (200), depois obtenha novo ticket e aguarde source. A revogação encerra os pares e invalida tickets pendentes. Não repita a rotação automaticamente após timeout. Consulte o PUT e verifique o estado da publicação.

Em 401 renove a sessão do dispositivo. Em 403 ou 404 pare e confira acesso, sala e ambiente. Em 429 ou 503 aguarde com espera progressiva. A API bloqueia tickets durante revogações pendentes. No WebSocket, 4001 permite nova tentativa, revoked ou 4003 exige parar e limpar os pares, 4002 ou 1009 exige corrigir o protocolo ou tamanho. Execute a publicação fora da thread da interface. Preserve a opção local em separado.

## Aceitação

Teste a mesma faixa em duas fontes simultâneas, com larguras de 500 e 1599 pixels, atualização de texto, recarga, encerramento e isolamento entre contas. Confira a altura e a fonte em pixels. Valide em dois computadores físicos com OBS e LIVE Studio. Antes de liberar links estáveis, mantenha a transmissão além de 14 minutos, reinicie o aplicativo sem trocar a URL, revogue o acesso e confirme que o link anterior continua inválido. Registre consumo de CPU e cotas da Cloudflare sem expor identificadores.

## Retorno para o desktop 1.161.0

O backend isolado já aceita ticker. O Worker publicado já oferecia a sala persistente. O receptor publicado no Cloudflare Pages corresponde ao commit e97d1a9 do repositório de overlays. Ele arma o temporizador da primeira mensagem uma única vez, evitando uma reconexão indevida aos 15 segundos.

- Piloto local com PostgreSQL e duas contas autorizadas. O PUT retornou 201 e depois 200. Outra conta recebeu 403 ao tentar publicar e 404 ao tentar excluir. Na conta B, o teste terminou com ticker revogado. Para começar use a conta A ou reative explicitamente na B.
- Sete testes passaram incluindo chat, faixa, duas fontes Chromium de 500 e 1599 px na mesma máquina, altura 80 px, fonte 32 px, edição, recarga, falha simulada na troca de credencial, recuperação e rejeição de ticket anterior à revogação.
- Ensaio separado com Worker e Pages públicos em 14 min 28 s. Após mais de 14 minutos o publicador de laboratório fechou e reabriu a sessão com novo ticket na mesma sala. As fontes retomaram o mesmo link. Após revogar e gerar outro ID, a URL antiga permaneceu recusada.
- Em 840 s com texto fixo, o executor Node consumiu 2545 ms de CPU. O Chromium mediu 0,16 s e 0,13 s de tarefas nas páginas via TaskDuration. Isso não mede CPU total do navegador, animação contínua ou consumo do desktop.
- Leituras agregadas durante a homologação, com mudança de dia UTC entre elas. Workers marcou 598/100000 e depois 33/100000 solicitações diárias. Durable Objects mostrou 335 solicitações, 1,29 GB-s e 749,57 kB de SQLite na consulta do novo dia. Não atribuir esses totais a uma única transmissão.

Continue no desktop com o botão experimental, renovação automática, reconexão e revogação. Valide o reinício do processo nativo, queda real de rede e duas máquinas físicas com OBS e LIVE Studio antes de liberar. A API de produção permanece desabilitada para este piloto.
