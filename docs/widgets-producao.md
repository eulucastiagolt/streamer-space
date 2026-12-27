# Widgets HTML do desktop 1.166.1

O app mantém um slot html-<uuid> por conta e fonte, inclusive para cada cena. O cliente usa o JWT do dispositivo em https://live.streamerspace.com.br e envia requisições sem corpo.

- PUT /api/v1/overlays/links/by-slot/html-<uuid> retorna id, slot e active. Repita o mesmo PUT para recuperar a sala. Não reative uma fonte revogada automaticamente.
- POST /api/v1/overlays/{id}/publisher fornece um ticket de uso único por 60 segundos. Renove a sessão do dispositivo em 401. Pare em 403 e repita com espera progressiva em 429 ou 503.
- Conecte a wss://live.streamerspace.com.br/rooms/{id}/signal com origem https://live.streamerspace.com.br e subprotocolos ss-v1 e ticket. Após ready solicite source. Copie https://widgets.streamerspace.com.br/ID somente após validar os 22 caracteres do identificador. Preserve o ID em reconexões. Renove antes de 15 minutos com novo ticket. O canal ss-html-v1 usa o catálogo estático do receptor. Não registre IDs privados, links ou credenciais.
- DELETE /api/v1/overlays/links/{id}/credential revoga e POST regenera. A fila 039 bloqueia a emissão enquanto houver revogação pendente. A função de limpeza tenta novamente a cada hora. Se o Worker estiver inacessível, a desconexão imediata não é garantida.

## Link direto

O endereço da fonte no OBS e no LIVE Studio é sempre `https://widgets.streamerspace.com.br/{source}`. Envie `X-Overlay-Transport: ss-html-ws-v1` no PUT. Se a resposta incluir active=true, transport=ss-html-ws-v1 e um source válido de 22 caracteres base64url, permita copiar imediatamente. Mantenha o link durante reconexões. Após regenerar, repita o PUT. Nunca reative por conta própria.

Com esse transporte, repita o cabeçalho no POST de publicador e use Authorization Bearer com o ticket na abertura de `wss://live.streamerspace.com.br/api/v1/overlays/{id}/ws`, sem Origin. Confira o mesmo source no ready. Preserve o fluxo anterior quando a resposta não negociar transporte. A negociação exige OVERLAY_HTML_WS=yes nas Functions de produção e HTML_WS=yes no Worker. O limite de 70 conexões por dia UTC é global para o transporte WebSocket, incluindo renovações e fontes. O PUT não reserva conexões. As mensagens passam pelo Worker. O R2 permanece desligado.

## Implantação

Aplicar 037 e 039 no Neon. Publicar o Worker com overlay-lab/signaling/wrangler.jsonc e o dist do projeto streamer-space-overlays sem HTML_PILOT no Pages streamer-space-widgets. Verificar a resposta de /catalog.json, o canal ss-html-v1 e o fallback para IDs sem redirecionamento. A chave ISSUER_KEY do Worker deve ser exclusiva de produção, aleatória, de 32 bytes em hexadecimal minúsculo. Armazenar o mesmo segredo em OVERLAY_PRODUCTION_ISSUER somente nas Functions de produção do Netlify. Manter OVERLAY_HTTPS=true e a OVERLAY_KEY já existente. Confirmar CONTEXT=production no runtime. Não copiar os segredos do piloto. Se houver outro emissor usando o Worker, coordenar a rotação antes de trocar a chave.

Antes da liberação, validar duas contas, renovação, revogação, cenas e widgets com o desktop real, OBS e LIVE Studio. Manter os caminhos locais /local/ e /o/ e o chat anterior em /p2p/. A implantação do código sem a chave mantém a emissão HTML desativada. Para desativar, revogar as fontes ativas antes de retirar a chave e reimplantar. Preservar a fila até drenar todas as revogações.
