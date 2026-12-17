# API de feedback do desktop

A rota `/api/feedback/desktop` recebe JSON com texto e capturas PNG/JPEG em base64 ou multipart com capturas repetidas em `screenshots` e uma gravação. Envie GIF animado em `animation` para Ideia e MP4 H.264 sem áudio em `video` para Erro e Dúvida. O POST retorna 201 após a confirmação do Discord. Um erro permite uma nova tentativa a partir do rascunho.

O corpo multipart completo tem limite de 4 MiB, incluindo conteúdo dos anexos e o cabeçalho de cada parte. Mantenha a soma dos arquivos em até 4 MiB menos 16 KiB no desktop para dar espaço aos metadados. Imagens individuais podem ter até 2 MiB e as capturas somam no máximo 3 MiB. O corpo JSON tem até 4 MiB mais 16 KiB para acomodar a codificação base64 das capturas e os demais campos. Os limites de 30 segundos, 480 × 270 para GIF e 1280 × 720 para MP4 continuam valendo.

Para incluir o relato no histórico, envie `Authorization: Bearer <access_token>` no POST e no GET. Um POST sem sessão e sem e-mail é anônimo. Se o usuário digitar um e-mail, envie apenas o endereço verificado da mesma conta, sincronizado durante a ativação do dispositivo. O GET devolve os últimos 20 relatos da conta, com o último texto de resposta, se disponível.

A equipe recebe o identificador do relato no canal privado do Discord. Para atualizar o histórico use esse UUID na tabela `ss_desktop_feedback`. Atualize `status` e substitua `reply` pelo último texto destinado ao usuário usando a conexão administrativa. O caminho GPUI segue para o canal privado. O banco recebe apenas identificador, conta, assunto redigido, estado, resposta e data dos relatos autenticados.

## Publicação

A rota roda na função Astro existente do Netlify. Aplique `db/migrations/022-desktop-feedback.sql` no banco de contas. O endpoint usa as configurações de conta e Discord já disponíveis e aceita um webhook privado específico em `DESKTOP_FEEDBACK_DISCORD_WEBHOOK`.

Para validar localmente, faça o build com `NETLIFY=true npm run build` e rode `node --test tests/desktop-feedback.test.mjs tests/diagnostics-v3.test.mjs` em Linux com FFmpeg e Python 3 para gerar os anexos sintéticos de teste em memória. A suíte simula o Discord e o banco. Em homologação com o executável, valide o limite de 4 MiB, a entrega no canal privado, a nova tentativa após falha e o histórico com duas contas.
