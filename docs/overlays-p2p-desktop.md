# Chat P2P v1 para o desktop 1.150.0

Use a URL devolvida pela API sem reconstruir o caminho. /o/ atende o chat local no deploy normal e o [Worker apenas na homologação isolada](overlays-worker.md). Ver [ativação e custos](overlays-homologacao.md).

- Origem de chatLinks em `https://live.streamerspace.com.br`, sem barra final.
- Sinalização em `https://live.streamerspace.com.br/api/v1/overlays/signal`.
- Fonte em `https://live.streamerspace.com.br/p2p/<id>#<segredo>`.
- Usar o JWT de acesso de dispositivo do site (15 min, sessão ativa). Nunca enviar o token do servidor local, refresh token ou JWT para a fonte. Não registrar cabeçalhos, tickets, URLs completas, frames ou SDP. Não usar query strings.

## Identidade e API

Enviar `Authorization: Bearer <JWT>` em todas as operações HTTPS, sem corpo. Usar um slot permanente por fonte lógica, com 1 a 64 caracteres de a-z, 0-9, hífen ou sublinhado. Não derivar de dispositivo, nome editável, sessão ou posição na lista. Após reinstalar, listar os slots da conta antes de criar fontes adicionais. Usar o UUID retornado como chave das configurações. A prova não sincroniza layouts do aplicativo.

| Operação | Resultado |
| --- | --- |
| PUT /links/by-slot/chat-principal | 201 na criação, 200 ao recuperar. Repetir inclusive após timeout. |
| GET /links | 200 com todos os slots da conta, inclusive revogados. |
| DELETE /links/{id}/credential | 204. Desativa somente a leitura dessa fonte e encerra os pares. |
| POST /links/{id}/credential | 200. Gera outro segredo e encerra os pares. Cada chamada invalida a credencial anterior. Após timeout, recuperar por PUT. |

Exemplos de PUT ativo, lista e PUT após revogação, respectivamente. POST devolve a estrutura do primeiro com outro fragmento. Valores fictícios.

```json
{"id":"148ab7de-e9e6-4742-981b-0552c2d04725","slot":"chat-principal","url":"https://live.streamerspace.com.br/p2p/148ab7de-e9e6-4742-981b-0552c2d04725#aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
[{"id":"148ab7de-e9e6-4742-981b-0552c2d04725","slot":"chat-principal","active":1}]
{"id":"148ab7de-e9e6-4742-981b-0552c2d04725","slot":"chat-principal","url":null}
```

A lista usa 0 para inativo. PUT nunca reativa uma credencial revogada. O link não expira com o login. HTTP 401 requer renovar o acesso, 404 indica rota inválida ou recurso indisponível para a conta, 503 indica indisponibilidade temporária. Erros sem corpo.

## Sinalização HTTPS

O módulo ES `overlay-lab/http-signal.js` exporta `openHttpSignal(signal, request = fetch)`. Usar no modo experimental no lugar de new WebSocket. Expor ao publicador somente o transporte aprovado. Em uma webview de origem diferente, passar uma função request nativa compatível com fetch, restrita ao destino acima. A API não libera CORS genérico. Não confiar em uma URL fornecida pelo usuário. O adaptador consome os frames auth e heartbeat localmente e entrega os demais em onmessage. O laboratório WSS antigo continua disponível somente para testes.

Uma sessão por publicador e uma por navegador. O publicador envia o JWT e o receptor usa o segredo do fragmento, ambos em Authorization Bearer. O servidor exige Origin da própria página para o receptor. Cada chamada é POST JSON com no máximo 32 KiB e 64 frames. Na abertura, omitir ticket e usar frames vazio. Exemplo do desktop e da resposta, com valores fictícios.

```json
{"role":"publisher","overlayId":"148ab7de-e9e6-4742-981b-0552c2d04725","frames":[],"close":false}
{"ticket":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","messages":[{"type":"ready","peerId":"P","iceServers":[]},{"type":"lease"}]}
```

Cada consulta seguinte repete a autorização, role, overlayId e o ticket recebido. Usar close true para encerrar. O ticket é temporário, exclusivo do participante e independente de peerId. Consultas vazias recebem mensagens pendentes. Com tráfego, enviar em lotes após 30 ms. Sem tráfego o intervalo aumenta de 750 ms até 5 s no desktop e 15 s no receptor. O próximo contato detecta revogação. O servidor descarta sessões após 35 s sem contato. Fechar o P2P localmente se a autorização não for renovada em 35 s. Na perda de resposta, iniciar nova negociação. Até 12 receptores por overlay. O publicador mais recente substitui o anterior.

HTTP 400 indica pacote inválido, 401 exige renovar acesso, 403 encerra por falta de autorização ou credencial revogada, 409 indica publicador substituído, 410 pede nova sessão, 413 excede tamanho, 429 excede limite e 503 indica indisponibilidade temporária. O adaptador traduz os status nos códigos locais abaixo.

P e R representam UUIDs temporários de conexão e S é o UUID temporário do par. Cada linha abaixo é um frame individual do adaptador. Os dois primeiros são entradas locais, nunca enviados no corpo HTTP. Enviar SDP integral de localDescription.

```json
{"type":"auth","role":"publisher","overlayId":"148ab7de-e9e6-4742-981b-0552c2d04725","token":"JWT_DO_DISPOSITIVO"}
{"type":"auth","role":"receiver","overlayId":"148ab7de-e9e6-4742-981b-0552c2d04725","token":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
```

Servidor para desktop e depois para navegador, em respostas distintas. Sem publicador, o navegador aguarda após ready. Aplicar iceServers ao criar cada RTCPeerConnection.

```json
{"type":"ready","peerId":"P","iceServers":[{"urls":"stun:stun.example.org:3478"},{"urls":"turns:turn.example.org:5349","username":"1800000000:uuid","credential":"temporaria"}]}
{"type":"peer","peerId":"R","sessionId":"S"}
{"type":"ready","peerId":"R","iceServers":[]}
{"type":"peer","peerId":"P","sessionId":"S"}
```

Desktop cria um canal ordenado e confiável ss-overlay-v1 por receptor antes da oferta. Sem áudio ou vídeo. Enviar ao servidor com ID de destino. Servidor substitui pelo remetente. Abaixo, entrada e saída de cada encaminhamento. Enfileirar ICE até definir remoteDescription. Descartar sessões antigas.

```json
{"type":"offer","peerId":"R","sessionId":"S","sdp":"v=0\r\n..."}
{"type":"offer","peerId":"P","sessionId":"S","sdp":"v=0\r\n..."}
{"type":"answer","peerId":"P","sessionId":"S","sdp":"v=0\r\n..."}
{"type":"answer","peerId":"R","sessionId":"S","sdp":"v=0\r\n..."}
{"type":"ice-candidate","peerId":"P","sessionId":"S","candidate":{"candidate":"candidate:1 1 UDP 2122260223 192.0.2.1 5000 typ host","sdpMid":"0","sdpMLineIndex":0}}
{"type":"ice-candidate","peerId":"R","sessionId":"S","candidate":{"candidate":"candidate:1 1 UDP 2122260223 192.0.2.1 5000 typ host","sdpMid":"0","sdpMLineIndex":0}}
```

Fechar o par ao receber left e todos os pares da fonte ao perder autorização. Renovar o JWT pelo fluxo existente antes de 15 min. O adaptador ignora o heartbeat legado e gera onclose sem depender de um aviso assíncrono.

```json
{"type":"lease"}
{"type":"left","peerId":"R","sessionId":"S"}
```

Códigos locais 4000 para falhas transitórias, 4001 para renovar acesso, 4002 para pacote inválido, 4003 para revogação ou acesso negado, 4008 para limite, 4009 para substituição e 1009 para tamanho excessivo. Até 120 unidades por segundo por sessão, contando requisições e frames. Repetir falhas transitórias com espera de 500 ms dobrando até 15 s. Parar em revogação ou substituição.

## DataChannel

Desktop para receptor, primeiro ao abrir e após resync, depois incrementais. Guardar até 60 mensagens no snapshot. Novo streamId ao reiniciar o fluxo. seq inteiro seguro crescente, timestamp Unix em ms.

```json
{"type":"snapshot","streamId":"live-1","seq":1,"messages":[{"id":"m1","author":"Ana","text":"Oi","timestamp":1798000000000}]}
{"type":"chat.message","streamId":"live-1","seq":2,"message":{"id":"m2","author":"Bia","text":"Olá","timestamp":1798000001000}}
```

Receptor para desktop em lacuna ou troca inesperada de fluxo. O snapshot substitui o histórico. O servidor não recebe os frames de chat.

```json
{"type":"resync"}
```
