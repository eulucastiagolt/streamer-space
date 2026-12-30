# Overlays HTML por WebRTC para o desktop 1.163.0

O receptor está em homologação. Mantenha a opção experimental desligada por padrão e preserve as fontes locais, a faixa anterior e o PNG. O desktop continua responsável por resolver o widget ou cena da conta, montar o estado e produzir os eventos. O receptor só executa os arquivos estáticos do catálogo incorporado ao build.

## Sala e link

Use o [piloto local](overlays-piloto-local.md) e o fluxo de [autenticação do dispositivo, sinalização e renovação](widgets-desktop.md). A API é a do piloto em TLS com a origem local mapeada para `https://live.streamerspace.com.br`. Não envie as credenciais do piloto para a Netlify.

1. Persista um UUID local em minúsculas por fonte e conta, inclusive para a cena principal. Faça `PUT /api/v1/overlays/links/by-slot/html-<uuid>` com o JWT do dispositivo. Reutilize o mesmo slot em cada inicialização. Confira `active` e guarde o `id` retornado, que é o UUID da sala. Se inativo, peça reativação explícita.
2. Obtenha o ticket de uso único em `POST /api/v1/overlays/{id}/publisher`. Abra `wss://streamer-space-html-pilot.lucas02007.workers.dev/rooms/{id}/signal` com Origin `https://live.streamerspace.com.br` e subprotocolos `["ss-v1",ticket]` em até 60 segundos. Não distribua a chave de emissão.
3. Após `ready`, envie `{"type":"source"}`. Valide o campo `source` contra `^[A-Za-z0-9_-]{22}$`. Copie somente `https://streamer-space-html-pilot.lucas02007.workers.dev/<source>`. Esse link é privado e funciona em múltiplas fontes. Nunca registre o link, tickets, eventos ou arquivos.
4. Mantenha heartbeat a cada 5 s. Renove no minuto 14 da sessão de 15 minutos com outro ticket e a mesma sala. Ao fechar ou reiniciar, não gire a credencial. Refaça a negociação de cada par, transporte e estado após reconexão. A origem do receptor e as salas de homologação são independentes de widgets.streamerspace.com.br.
5. Use `DELETE /api/v1/overlays/links/{id}/credential` para revogar e `POST` no mesmo caminho para trocar ou reativar explicitamente. Pare em 403, 404 ou fechamento 4003. Em 503 tente novamente com espera progressiva. Não reutilize salas de chat, ticker ou widget para o piloto HTML.

## Canal ss-html-v1

Abra um único RTCDataChannel confiável e ordenado por par, sem limites de retransmissão. Envie strings JSON de até 60.000 bytes UTF-8. Espere a drenagem de bufferedAmount para evitar filas de mídia. Cada par tem suas próprias assinaturas, arquivos e pedidos. Os números de identificação só valem naquele canal.

Envie uma montagem ao abrir. Use a chave de pages em renderers/catalog.json, substituindo :id por um identificador local de 1 a 128 letras ASCII, dígitos, sublinhados ou hífens. Exemplos incluem principal, custom/minha-cena, screen/avisos, chat, ticker e obs-dock/events. O query é opcional, limitado a 2048 caracteres e contém somente parâmetros visuais. Não inclua URL, token ou caminho de arquivo.

```json
{"type":"mount","route":"custom/minha-cena","query":""}
```

O receptor responde com ready quando a página está carregada e envia as assinaturas necessárias. Exemplos do receptor para o aplicativo em JSON por linha

```json
{"type":"ready"}
{"type":"subscribe","id":1,"path":"/custom/minha-cena/layout-events?alerts=1&queued=1"}
{"type":"unsubscribe","id":1}
```

Associe cada path a uma operação interna permitida para a fonte selecionada. Valide a conta, cena, filtros e destino em cada pedido. Nunca faça proxy arbitrário de solicitações do receptor. O caminho omite o prefixo local /overlay/{token}. Os caminhos terminam em /events ou /layout-events e incluem os filtros do renderizador. Envie o estado inicial completo imediatamente em cada assinatura. Interrompa a assinatura no unsubscribe e limpe o par em left ou desconexão.

Envie o nome e o conteúdo estruturado do evento SSE correspondente. Use message para eventos sem nome. Não serialize data duas vezes. Reenvie o layout completo a cada edição. Envie eventos nomeados de chat, configuração, metas, timers e demais widgets com os mesmos nomes e estruturas do servidor desktop. A cena mantém suas dimensões CSS e respeita a posição e o tamanho de cada camada. Janelas menores recortam a cena.

```json
{"type":"event","id":1,"name":"message","data":{"id":"minha-cena","width":1280,"height":720,"layers":[{"kind":"text","x":0,"y":0,"width":640,"height":80,"size":32,"color":"white","text":"Ao vivo"}]}}
```

## Mídias

Antes de enviar um evento ou entrega que use arquivo privado, envie seus bytes autorizados em partes base64 independentes, em ordem, sem intercalar arquivos. Use até 32 KiB de bytes brutos por mensagem. Mande o MIME na primeira parte, last verdadeiro na última. Aguarde stored. Use um ID opaco por versão do arquivo e reutilize o ID enquanto o canal estiver aberto. No novo canal reenvie os arquivos necessários.

```json
{"type":"asset","id":"foto1","mime":"image/png","data":"<base64>","last":true}
{"type":"stored","id":"foto1"}
```

Campos de ID do desktop como widgetSettings.asset, sound, media e animation recebem o ID simples. Para campos de URL como artwork ou avatar, use o objeto `{"$asset":"foto1"}`. O receptor cria uma URL blob interna. Os recursos públicos empacotados como /gifts/images/ continuam locais ao receptor. URLs externas não são carregadas. Use PNG, GIF, WebP, JPEG, AVIF, áudio MPEG/WAV/OGG/MP4/WebM, vídeo MP4/WebM ou JSON Lottie autocontido. O navegador precisa suportar o codec. O limite é 512 arquivos, 4096 partes por arquivo e 64 MiB acumulados por canal. Planeje uma reconexão antes de ultrapassar esses limites.

Para um event ou response grande, divida a string JSON em partes consecutivas sem quebrar pares Unicode. Use `{"type":"part","text":"...","last":false}` e finalize com last verdadeiro. Limite total de 2.097.152 unidades UTF-16. Respeite também os 60.000 bytes em cada envelope.

## Reprodução e confirmação

O receptor solicita a próxima entrega pelo equivalente ao POST local de /playback e informa completed apenas após a conclusão. Exemplo em ordem de troca

```json
{"type":"request","id":2,"path":"/playback?mode=screen&id=avisos","body":{}}
{"type":"response","id":2,"status":200,"body":{"cursor":"c1","output":{"alert":{"text":"Olá","seconds":2,"volume":0}}}}
{"type":"request","id":3,"path":"/playback?mode=screen&id=avisos","body":{"completed":"c1"}}
{"type":"response","id":3,"status":204}
```

Mantenha o long polling da fila e responda 204 quando expirar sem itens. Evite respostas vazias em laço rápido. Para mode=scene respeite id e channel (action, alerts, gift-jar). Envie output para ações e telas, event para widgets e alertas de atividade, além de cursor e startedAt conforme o desktop. Considere cada consumidor separadamente. Valide o cursor contra a entrega feita àquele par e destino. Aceite confirmações repetidas de forma idempotente. Com acknowledge verdadeiro, apenas confirme. Não confirme no envio. Em cancel com o mesmo id interrompa o pedido pendente. Responda também a /chat-display com 204 após validar ou descartar os diagnósticos. O receptor admite 64 pedidos simultâneos.

## Validação

No projeto do site, consulte overlay-lab/pilot/html.test.mjs para a API e a fila, overlay-lab/signaling/source.test.mjs para cenas e renovação e overlay-lab/signaling/renderers.test.mjs para o catálogo. Valide no desktop real o mesmo link em OBS e LIVE Studio em outro computador, edição durante a transmissão, áudio, reconexão, reinício sem troca do ID e revogação. A liberação de produção continua pendente.
