# Homologação HTTPS de overlays

Veja o [piloto WebRTC com Cloudflare](overlays-worker.md) para o contrato de tickets de uso único. As instruções abaixo descrevem o transporte HTTPS anterior.

O site Astro atende a página, o gerenciamento dos links e a sinalização por POST no domínio live. O desktop processa os eventos e publica pelo DataChannel. O OBS ou LIVE Studio renderiza o chat. Nenhum servidor WSS adicional é necessário nesse modo. O laboratório WSS usa SQLite isolado e não é fonte de dados da homologação.

## Ativação controlada

1. Manter os links atuais. Usar branch de teste do Neon e credenciais do emissor correspondente. Executar a migração idempotente db/migrations/037-overlays.sql com conexão direta após as migrações de contas. O comando npm run accounts:migrate executa toda a sequência do projeto.
2. Configurar no runtime de teste STREAMER_ACCOUNTS_DATABASE_URL, STREAMER_DEVICE_JWT_SECRET e OVERLAY_KEY exclusiva, gerada com 32 bytes aleatórios em hexadecimal minúsculo. Preservar essa chave e os dados de ss_overlays em backups separados. O HMAC usa o UUID e o nonce. Perder a chave ou regenerá-la invalida os links. Não copiar chaves de produção para o laboratório.
3. Habilitar OVERLAY_HTTPS=true apenas no ambiente destinado ao teste, com domínio live e acesso controlado. As rotas retornam 404 por padrão. A raiz do domínio responder não confirma publicação dessas rotas. Verificar redirecionamentos, restrição de tráfego por IP na borda, logs sem credenciais e execução da limpeza programada. Em previews sem agendamento executar a limpeza de salas vencidas separadamente.
4. No desktop usar [o contrato HTTPS](overlays-p2p-desktop.md). Renovar o acesso no serviço de contas existente via POST /api/v1/account/device/refresh com {"refreshToken":"<valor>"} e usar accessToken. Testar a ponte nativa se a webview usar outra origem. O teste do desktop simula a permissão de CORS.
5. STUN_URL é opcional. Para TURN, configurar TURN_URL e TURN_SECRET compatível com TURN REST. As credenciais duram uma hora. Sem configuração, apenas candidatos locais. Inspecionar candidateType do par selecionado via getStats.
6. Validar duas contas, renovação após 15 min, logout, duas fontes, reinício, revogação e regeneração. Verificar no OBS e no LIVE Studio se a URL completa mantém o fragmento ao salvar e reabrir antes do desktop. Não mover o segredo para a query. Não liberar antes dessa confirmação.
7. Para reverter, desabilitar a flag e preservar banco e chave. O rollback SQL limpa salas e remove permissões de runtime sem apagar identidades. Reaplicar a migração para restaurar permissões.

## Consumo e privacidade

Com um publicador e um receptor estáveis, estimar 720 + 240 = 960 chamadas/hora por overlay, além das negociações. Uma fonte aberta aguardando sozinha gera cerca de 240 chamadas/hora. Cada consulta normal lê e atualiza a sala, e o publicador também revalida a sessão do desktop. Medir créditos da Netlify, atividade e transferência do Neon antes de ampliar. O polling pode impedir suspensão do banco. Não há garantia de custo zero.

A sala contém identificadores temporários, hashes de tickets e sinalização pendente, inclusive SDP e candidatos ICE que podem conter endereços de rede. Não contém chat. A API descarta pares vencidos ao processar a sala e uma função horária limpa salas inativas na implantação com agendamento habilitado. A rotação ou revogação limpa a sala imediatamente. Pares conectados detectam a alteração na próxima consulta ou fecham ao expirar a autorização.

## Prova local

Com dependências da raiz instaladas, executar npm ci --prefix overlay-lab e npm test --prefix overlay-lab em Node 22.23.5 com CHROMIUM apontando para o executável. Os testes usam PGlite, JWT assinado com chave de teste e interceptação HTTP pelo Playwright. Não usam produção, certificados públicos ou contas reais.

## Piloto 1.151.0 com orçamento adicional de R$ 0

Antes de habilitar, confirmar no painel os planos reais, saldo do ciclo, uso dos outros projetos, limites rígidos e ausência de recarga automática ou excedentes faturáveis. As referências públicas não comprovam saldo. Se não for possível garantir o teto financeiro e reservar capacidade para o site principal, manter OVERLAY_HTTPS desativado e continuar em PGlite.

- [Netlify Free por créditos](https://www.netlify.com/pricing/) inclui 300 créditos mensais. A tarifa publicada de 2 créditos por 10 mil requisições dá cerca de 0,192 crédito por hora de uma dupla estável, somente em requisições. Somar execução, banda e deploy. Uma fonte sozinha, esquecida por 30 dias, faz cerca de 172.800 chamadas.
- [Neon Free](https://neon.com/pricing) inclui 100 CU-h por projeto por mês. Consultas a cada poucos segundos podem impedir a suspensão após cinco minutos. Mesmo uma fonte ociosa durante 30 dias a 0,25 CU constantes consumiria 180 CU-h. A limpeza horária também pode acordar o banco. Uma branch no mesmo projeto compartilha a cota.
- Começar com uma conta de teste controlada, um publicador e duas fontes durante 30 minutos. Estimar 600 chamadas em regime estável, mais aberturas, renovação, reconexões e gerenciamento. Sem TURN contratado. Registrar consumo antes e depois, validar a renovação real do JWT e medir o atraso da revogação.
- Encerrar as fontes e o publicador ao fim do ensaio. Desligar a flag, conferir que as rotas retornam 404 e verificar o retorno do consumo ao nível anterior. Desativar apenas a flag não impede tentativas de uma fonte que ficou aberta.
- Não publicar em produção para fazer esse ensaio. Verificar se o host live pode ser isolado do site principal antes de associar um deploy. O filtro de origem sozinho não restringe o acesso a uma conta piloto.
