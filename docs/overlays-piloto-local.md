# Homologação local do chat 1.160.0

O piloto usa o [contrato do Worker](overlays-worker.md) com PostgreSQL 17 exclusivo, duas contas fictícias e a origem HTTPS fixa do desktop. Não requer deploy, alteração no DNS público, Neon, Netlify ou TURN. Consome recursos da máquina e cota do Worker real. Antes de cada rodada confira a margem do plano e registre as métricas. Ampliar o teste para infraestrutura paga depende de aprovação.

## Computador do publicador

Use uma máquina de teste com Docker Compose, Node 22.23.5, OpenSSL, Chromium e certutil do NSS. Reserve as portas IPv4 14321 e 443 no loopback. A partir da raiz do site, com as dependências já instaladas, execute a sequência abaixo. Numa instalação nova rode antes `npm ci` e `npm ci --prefix overlay-lab`. A chave do Worker deve estar em `~/.config/streamer-space-signaling/issuer` com acesso apenas do proprietário. Não a copie para o projeto.

```sh
cd overlay-lab/pilot
sh prepare.sh
docker compose up -d --wait
docker compose logs backend
node check.mjs
node pending.mjs
```

Espere a mensagem “API pronta” antes dos testes. O preparo gera uma CA de laboratório restrita ao domínio, destrói a chave da CA e emite um certificado de sete dias. A pasta privada `.env.pilot` fica fora do Git. Repita o preparo apenas ao renovar o certificado, com o serviço parado. Ele preserva as chaves do banco, dos links e do JWT.

O backend monta a chave como arquivo somente para leitura. A API recebe conexões em 127.0.0.1:443, sem redirecionamentos. O PostgreSQL não publica porta. A inicialização aplica 001, 009, 012, 017, 037 e o SQL do piloto. A tabela de identidades local representa apenas os campos necessários do Neon Auth. O adaptador pg executa as consultas do site com conexões reais. A conta local permite aprovar manualmente um código nas contas Piloto A e B. Use somente numa máquina de teste confiável, pois qualquer usuário local pode aprovar códigos. A verificação de revogações roda a cada minuto enquanto o backend estiver ativo.

Os testes rotacionam as credenciais dessas contas. Execute sem fontes ativas. A conta A é usada no ensaio de vídeo e a B no teste de bloqueio por revogação pendente. A primeira etapa exige que a página esteja desabilitada. Após os testes acima passarem, habilite o receptor para esta execução do backend.

```sh
docker compose kill -s SIGUSR2 backend
node check.mjs --receiver
DESKTOP="$HOME/Documentos/Projetos/Rust/Stream Space App" PILOT_RENEW=yes node --test desktop.test.mjs
```

O sinal SIGUSR2 abre a rota sem reiniciar o serviço. O receptor é desabilitado a cada reinicialização. O último comando usa o publicador JavaScript do projeto desktop, eventos SSE sintéticos e uma ponte Node no lugar da sessão Rust. O Chromium usa um perfil temporário com a CA local e resolução privada. Sem PILOT_RENEW, o ensaio pula a espera de 14 minutos. Em caso de 429 durante repetições rápidas, aguarde o fim da janela de um minuto. O simulador de rede restringe uma fonte adicional a relay sem servidor TURN. As rotas públicas e o transporte anterior em /p2p/ ficam fora do servidor de laboratório.

Para a sessão nativa, configure estas variáveis no processo de desenvolvimento. Use a pasta overlay-lab do projeto Astro e uma compilação debug do desktop.

```sh
export STREAMER_SPACE_ACCOUNT_DEV_ORIGIN=http://127.0.0.1:14321
export STREAMER_SPACE_CHAT_WORKER=staging
export OVERLAY_LAB="$(cd .. && pwd)"
```

O login normal com Google usa o Astro em http://localhost:4321. A porta 14321 é exclusiva do piloto com contas fictícias. Use o endereço IPv4 explícito acima tanto no app como no navegador. Confirme que a página diz “Vincular desktop de teste”. Digite apenas o código exibido pelo app de teste e use Piloto A. Não use a conta real. O cliente Rust já resolve live.streamerspace.com.br para 127.0.0.1. Configure a confiança no certificado público `.env.pilot/ca.pem` no perfil de teste que o cliente TLS utiliza. Não desative a validação TLS. Confirme a resposta 401 sem JWT e sem redirecionamento.

```sh
curl --noproxy '*' --resolve live.streamerspace.com.br:443:127.0.0.1 --cacert .env.pilot/ca.pem -sS -o /dev/null -w '%{http_code}\n' https://live.streamerspace.com.br/links
```

## Computador do OBS e do LIVE Studio

1. Use um perfil exclusivo, sem fontes de produção. Transfira somente **ca.pem** por canal confiável e confira a impressão com `openssl x509 -in ca.pem -noout -fingerprint -sha256` em ambos. Confie nessa CA apenas no ambiente descartável de teste. Não copie live.key, o diretório privado nem a chave do Worker.
2. Com SSH já autorizado na rede isolada, abra no segundo computador `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:443:127.0.0.1:443 usuario@IP_PRIVADO_DO_PUBLICADOR`. A porta local precisa estar livre e o sistema precisa permitir o vínculo à 443. O túnel transporta HTTPS. O WebRTC ainda precisa de rota direta entre os computadores e ambos precisam alcançar o Worker via WSS.
3. Apenas no segundo computador, salve uma cópia do arquivo hosts e acrescente `127.0.0.1 live.streamerspace.com.br` em /etc/hosts ou %SystemRoot%\System32\drivers\etc\hosts. Reinicie os aplicativos. Teste o curl acima usando o caminho local de ca.pem e omitindo --resolve. Verifique também que o endereço remoto observado é 127.0.0.1. Se a resolução privada ou a confiança falhar, interrompa antes de inserir o link.
4. Copie o link completo no botão do publicador para as duas fontes de navegador. Mantenha a janela auxiliar aberta. Não registre o fragmento em logs ou capturas. Salve e reabra as fontes antes do publicador para conferir a persistência da credencial.
5. Teste 500 mensagens, últimas 60, exclusão e ausência de duplicatas. Mantenha a transmissão por mais de 15 minutos, envie outra mensagem e confira renovação, reinício, saída e troca de conta. Revogue a credencial e verifique a limpeza nas duas fontes e a rejeição do link antigo. Repita sem rota direta, mantendo HTTPS e WSS. A fonte deve ficar vazia. Registre consumo e tempos, sem mensagens ou credenciais.

Para reiniciar o servidor mantendo os IDs de widgets, use `docker compose restart backend`. O encerramento completo abaixo revoga também as fontes persistentes.

## Reversão

Feche as fontes, apague os links de teste, encerre o túnel e restaure o hosts do segundo computador. Remova a confiança na CA dos perfis de teste dos dois computadores. Feche a janela do publicador e saia da conta de teste. Remova as três variáveis do processo de desenvolvimento. No primeiro computador, a partir de overlay-lab/pilot, execute os comandos abaixo.

```sh
docker compose kill -s SIGINT backend
docker compose wait backend
docker compose logs --tail 4 backend
docker compose exec -T db psql -U postgres -d pilot -Atc 'SELECT count(*) FROM ss_overlay_revocations'
```

Confirme “Salas revogadas” e contagem zero antes de executar `docker compose down`. Se houver pendências, reinicie o backend com acesso ao Worker, aguarde a limpeza e repita a parada. Preserve o volume e as chaves até confirmar o fechamento. Reiniciar o piloto requer a sequência de verificações desde a API. Não reutilize os links antigos.

## Medições de 26/12/2026

Horários em UTC. O Analytics da Cloudflare agrega todo o script streamer-space-signaling e seu namespace, inclusive outras sessões na mesma janela. Os intervalos têm durações diferentes. Não representam créditos faturados nem saldo mensal.

| Intervalo | Worker / erros | Durable Objects / erros | duration da API | Linhas lidas / gravadas |
|---|---:|---:|---:|---:|
| 17h20–17h32, antes | 30 / 0 | 117 / 3 | 0,188360704 | 90 / 45 |
| 17h32–17h36, rodada curta | 15 / 0 | 44 / 1 | 0,070840832 | 36 / 24 |
| 17h37–17h52, renovação e falhas simuladas | 21 / 0 | 62 / 3 | 0,16261824 | 74 / 33 |

O Analytics indicou clientDisconnected às 17h35 na rodada curta e três ocorrências da mesma classificação na rodada longa. A causa das desconexões não foi determinada. A rodada com duas fontes fez três pedidos de publicador, incluindo um 401 proposital, e dois pedidos de receptor. Não houve chamadas do laboratório ao Neon ou à Netlify, pois a página, API e banco rodaram localmente. O conector Neon informou active_time de 914779 e cpu_used_sec de 0 tanto às 17h40 quanto às 17h52 para o projeto gratuito. Houve atividade externa no projeto. Esses contadores não medem CU-h do piloto. Não houve acesso ao saldo da Netlify ou à cota mensal restante do Neon.

O teste com PostgreSQL confirmou sessões concorrentes, isolamento de contas, 401, 403, 429, 503, recuperação da fila, CSP e Origin. As duas páginas Chromium receberam o chat, exibiram as últimas 60 de 500 mensagens, sincronizaram a exclusão e limparam a tela ao fechar a ponte e ao revogar. O publicador reiniciou. Na rodada longa, o publicador e as duas fontes renovaram tickets. Após 856 segundos, ambas receberam a mensagem 501. A ponte contou quatro pedidos de publicador, incluindo um 401 induzido, e quatro de receptor nas duas fontes principais. A fila ficou vazia e a verificação dos logs locais do Docker não encontrou as chaves, JWTs, tickets ou fragmentos. Não foram inspecionados logs remotos. Uma terceira fonte sem candidatos diretos repetiu a negociação sem abrir DataChannel. Faltam o login e logout nativos, OBS e LIVE Studio físicos, persistência do fragmento e redes reais sem rota.
