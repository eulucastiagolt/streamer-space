# Overlays HTML por WebSocket em homologação

Este piloto aceita `ss-html-ws-v1` para slots HTML. A opção é experimental. O desktop mantém fontes locais e WebRTC disponíveis. No modo WebSocket o Worker encaminha conteúdo, inclusive mídia e chat. O TLS termina na Cloudflare. O piloto não armazena o conteúdo no banco ou em R2.

## Cópia direta no desktop 1.166.0

No piloto, quando o PUT retornar active true e transport ss-html-ws-v1, use source se corresponder a `^[A-Za-z0-9_-]{22}$`. Copie imediatamente `https://streamer-space-html-pilot.lucas02007.workers.dev/{source}`. Inicie o publicador em segundo plano. A consulta não emite ticket nem reserva conexão. O receptor pode abrir primeiro e aguarda o publicador com novas tentativas de 500 ms até 15 s.

O ready confirma o mesmo source. Se a negociação confirmar WebSocket sem source, use o ready como nas versões anteriores. Se faltar transport, siga o fallback WebRTC. Preserve o endereço por conta e slot durante reconexões. Descarte-o ao trocar de conta, receber active false, revogar ou rotacionar a credencial. Após rotação explícita, consulte o PUT novamente. Nunca registre o endereço completo.

A negociação direta continua restrita ao piloto. Antes de distribuir, publique o receptor e o Worker compatíveis, configure o encaminhamento WSS, habilite a API de produção e valide com a conta oficial. Não combine um alias do piloto com o domínio de produção.

## Configuração do teste

Inicie o Docker em `overlay-lab/pilot` com as credenciais de homologação já preparadas. Use `OVERLAY_HTML_WS=yes docker compose up -d`. Aguarde a API em 127.0.0.1:14321 e use `docker compose kill -s SIGUSR2 backend` para o receptor legado de teste. Aponte somente o processo do desktop para a API local conforme o piloto anterior. Mapeie live.streamerspace.com.br para 127.0.0.1 no cliente HTTPS **e no cliente WSS** desse processo e confie na CA local do piloto. Nunca desabilite a verificação TLS. Não envie credenciais do piloto ao site público.

1. Envie `X-Overlay-Transport: ss-html-ws-v1` no PUT autenticado de `/api/v1/overlays/links/by-slot/html-<uuid-local>`. Confira o campo active. Se faltar transport, use WebRTC e omita o cabeçalho no POST. Mantenha o mesmo slot por conta e fonte. O ID da resposta identifica a sala.
2. Com transport confirmado, repita o cabeçalho no POST autenticado de `/api/v1/overlays/{id}/publisher`. A resposta 200 traz ticket descartável com expiresIn 60. Nunca registre tickets, aliases, eventos ou arquivos.
3. Abra `wss://live.streamerspace.com.br/api/v1/overlays/{id}/ws` pelo mapeamento local com Authorization Bearer do ticket e sem Origin. Confira ready com source base64url de 22 caracteres. Aceita ping WebSocket de protocolo. Não envie heartbeat da sinalização WebRTC.
4. Para o teste, gere o link **https://streamer-space-html-pilot.lucas02007.workers.dev/{source}**. Use o mesmo link em duas fontes de navegador. O computador receptor só precisa da URL do piloto. O domínio widgets.streamerspace.com.br continua em produção e não participa deste teste.
5. Para retirar a negociação em novas sessões sem derrubar as atuais, execute `docker compose kill -s SIGHUP backend`. Para manter a opção desligada no próximo início, omita OVERLAY_HTML_WS. Preserve a versão compatível do Worker e do receptor.

## Transporte

O Worker envia open e closed por peer. No open envie mount. Refaça todas as assinaturas e transferências a cada novo peer. Descarte os estados no closed. O transporte usa um objeto JSON por mensagem de texto.

```json
{"type":"data","peer":"p1","data":"{\"type\":\"mount\",\"route\":\"principal\"}"}
```

O campo data é JSON serializado do canal ss-html-v1. Siga o contrato HTML anterior para rotas, cenas, eventos, part, assets, stored, pedidos e confirmações. Cada peer tem suas próprias filas e identificadores. Autorize caminhos, arquivos e ACKs no desktop. Envie apenas mídias necessárias em blocos de até 32 KiB brutos. Espere stored antes da entrega e registre a conclusão apenas ao receber body.completed. Não confie em identificadores internos fornecidos pelo leitor.

O desktop pode agrupar até 64 envelopes data em items de um batch a cada 16 ms. Mantenha cada envelope em até 256 KiB e o conteúdo HTML em até 60.000 bytes. O Worker valida o lote inteiro, entrega em ordem e retira o envelope. Para desconectar um leitor envie close com peer fora do lote. O limite é de 16 leitores por sala e 16 emissões de tickets de leitor por minuto.

| Código | Ação do desktop |
| --- | --- |
| 4001 | Obter novo ticket e reconectar com o mesmo ID. A sessão dura até 15 minutos ou 10.000 mensagens de entrada por conexão. |
| 4002 | Interromper e conferir formato, tipo e limites de tráfego. |
| 4003 | Parar. A credencial foi revogada ou trocada. |
| 4009 | Parar a instância substituída para evitar disputa entre publicadores. |

Em queda de rede use espera exponencial. Na rotação use POST e na revogação DELETE em `/api/v1/overlays/links/{id}/credential`. A rotação muda o alias. A renovação de sessão preserva o alias.

## Cotas e validação

O piloto reserva até 70 conexões por dia UTC, incluindo publicadores, leitores e renovações. Cada conexão admite até 512 mensagens e 16 MiB por segundo. O limite agregado de 700.000 entradas corresponde a cerca de 35.000 requisições de mensagens pela proporção 20 para 1 da [tabela de preços da Cloudflare](https://developers.cloudflare.com/durable-objects/platform/pricing/). Há custos de requisições de abertura, autenticação, alarmes, duração e armazenamento. O limite local não mede os outros serviços da conta. Ao atingir o teto, o Worker recusa novas conexões e a API omite transport. Use `node overlay-lab/pilot/usage.mjs` para consultar reservas e entradas e segundos das conexões encerradas, agrupados pela data UTC de abertura. Os segundos somados por conexão não equivalem à duração faturada por objeto.

O roteiro físico usa uma cena principal e uma personalizada. No segundo computador abra o link em OBS e LIVE Studio, edite a cena, acione GIF e áudio, verifique a saída de áudio e os ACKs, aguarde mais de 15 minutos, reinicie o publicador e revogue o link. Confirme também o funcionamento das fontes locais. Não promover a produção antes dessa validação.

## R2 futuro

Manter desativado. Se aprovado, reservar no máximo 50% da franquia livre restante da conta para armazenamento e operações de cada classe. Fazer reserva global atômica antes de gravar ou ler e interromper novas operações quando faltar saldo ou métricas. Deduplicar por conta e hash do conteúdo, exigir autorização por objeto, expirar arquivos após 24 horas sem uso e remover referências na revogação. Preservar o envio direto em fragmentos como alternativa.

## Resultados em 27/12/2026

Com publicador de teste em Node e duas páginas Chromium na mesma máquina, a cena personalizada passou por 171 edições e mais uma alteração após renovar em 901,732 segundos. O publicador enviou 179 mensagens em 0,20 mensagem por segundo, incluindo os lotes e montagens. Recebeu 12 mensagens do Worker, incluindo aberturas. Esses números medem o tráfego do publicador nesse cenário, sem extrapolação para uma live real.

Após o teste longo, o piloto recebeu a correção de áudio e a contagem de entradas ao encerrar conexões. No teste curto da versão final houve 42 entradas agregadas em 12 conexões abertas em sequência, incluindo reconexões. Passaram ping, queda, reconexão, ACK individual de GIF e áudio WAV, substituição, rotação, revogação, isolamento entre contas e recusa de ticket reutilizado. As 53 rotas foram exercitadas com WebSocket simulado no Chromium. O catálogo de 51 camadas e a compatibilidade WebRTC também passaram. O limite de 70 conexões foi exercitado localmente no Miniflare. A produção permanece inalterada.
