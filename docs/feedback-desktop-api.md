# API de feedback do desktop

A rota `/api/feedback/desktop` roda na Netlify e encaminha os relatos ao canal privado do Discord já configurado. O POST confirma com 201 após a entrega. O site processa os arquivos em memória durante a requisição.

Para `category: "idea"`, exiba antes do envio “A descrição da sua ideia será publicada no Feedbackland. Remova dados pessoais antes de enviar.” A categoria basta em JSON e multipart. Só a descrição segue para o quadro. O campo opcional `ideaMedia: "public"` é aceito por compatibilidade. Capturas e GIFs são enviados apenas ao Discord privado, inclusive quando esse campo está presente.

Para ideias, leia também `published` na resposta 201. Se verdadeiro, use `ideaUrl` da resposta ou do histórico autenticado para consultar a ideia. Se for falso, informe “A equipe recebeu sua ideia, mas a publicação no Feedbackland não foi confirmada”. Não repita o envio automaticamente. O servidor evita a publicação fora de produção ou quando detecta conteúdo que precisa ocultar. Para as outras categorias, a resposta permanece `{"ok":true}`.

| Envio | Formato e limites |
|---|---|
| Texto e capturas | JSON com PNG/JPEG em base64, até dez imagens de 2 MiB cada e 3 MiB no total |
| Ideia com gravação | Multipart com GIF animado sem áudio em `animation`, até 480 × 270 |
| Erro ou Dúvida com gravação | Multipart com MP4 H.264 em `video`, até 1280 × 720, silencioso por padrão |
| Gravações | Até 3 MiB e 15 segundos |
| Anexos somados | Até 4 MiB. O corpo aceita mais 16 KiB para campos, base64 das capturas JSON ou encapsulamento multipart, considerando o limite de 3 MiB de arquivos em JSON. |

Para incluir a voz, envie `voiceConsent=true`, `privacyNoticeVersion=2026-12-17` e uma faixa AAC-LC mono de 48 kHz. O servidor verifica as faixas reais. Links do YouTube podem ser usados como texto na descrição e os identificadores do vídeo são preservados.

Para acompanhar o relato no histórico, envie `Authorization: Bearer <access_token>` no POST e no GET. O GET devolve até 20 relatos da conta e a última resposta. Um POST sem sessão e sem e-mail é anônimo. Para usar o e-mail verificado da própria conta, envie `emailConsent=true` com a versão vigente do aviso. Os aceites são booleanos em JSON e usam os textos `true` ou `false` em multipart. A finalidade, a data e a versão dos aceites ficam no banco, com o e-mail restrito ao atendimento.

## Publicação e homologação

Aplique `db/migrations/022-desktop-feedback.sql` e `db/migrations/023-desktop-feedback-consents.sql`, depois `db/migrations/029-feedback-idea.sql` no banco de contas. Para homologação local, faça o build com `NETLIFY=true npm run build` e rode `node --test tests/desktop-feedback.test.mjs tests/diagnostics-v3.test.mjs` com FFmpeg para os anexos sintéticos. Depois, valide a URL pública com um multipart de 4 MiB de anexos e um JSON com 3 MiB de capturas antes da codificação. Confira a entrega no Discord e a rejeição de envios acima do limite.
