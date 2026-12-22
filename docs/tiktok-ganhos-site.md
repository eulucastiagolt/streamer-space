# Ganhos estimados do TikTok no desktop 1.128.6

O desktop calcula o valor da live. O site soma os acumulados por conta e revisão em UTC−03. As estimativas vêm do dispositivo e servem apenas para exibição.

```http
POST /api/v1/account/tiktok-live/earnings HTTP/1.1
Authorization: Bearer <token-do-dispositivo>
Content-Type: application/json

{"username":"canal","revision":2,"entries":[{"sessionId":"live-abc","date":"2026-12-21","coins":100,"microsPerCoin":22152}]}
```

Com apenas esse lançamento em 21/12/2026, a resposta é

```json
{"date":"2026-12-21","dayCents":222,"monthCents":222,"yearCents":222,"dayCoins":100,"monthCoins":100,"yearCoins":100}
```

Os campos dayCoins, monthCoins e yearCoins somam as moedas dos presentes, incluindo o histórico já sincronizado.

Envie entries vazio para consultar. São aceitos até 100 itens e 32 KiB por corpo, com 30 requisições por minuto por conta. Cada sessão aceita até 128 caracteres ASCII entre letras, dígitos e `_.:-`. Moedas e cotação são inteiros positivos de até 2.147.483.647 e 1.000.000, respectivamente. Reenvios preservam a primeira cotação e o maior acumulado por sessão e dia.

Uma troca de perfil pelo PUT /api/v1/account/tiktok-live exige confirmação de perda do histórico. Por exemplo, envie `{"username":"novo","revision":2,"confirmEarningsReset":true}`. Em conflito, consulte o perfil vigente e descarte lotes de revisões anteriores.

## Taxa por diamante

O site arredonda o total de centavos de dólar do período com `round(coins × 39 / 100)`. Com dólar a R$ 5,68, o app envia 22.152 micros por unidade. Cem diamantes equivalem a US$ 0,39 e R$ 2,22.

O banco e a fila do desktop não identificam a taxa original. Preserve os reais registrados, inclusive em reenvios. A data e o valor da cotação não comprovam a versão.

Proposta para alinhar com o desktop antes de qualquer migração: incluir `usdMicrosPerCoin` por entrada, com 5000 ou 3900, persistido na origem junto à cotação e mantido em reenvios. Deixar ausente quando desconhecido. O servidor atual não persiste esse campo. Uma futura normalização deve preservar o original e aplicar `round(microsPerCoin × 39 / 50)` uma única vez apenas aos registros comprovados de 5000.

## Validação local

```sh
npm install --prefix /tmp/ss-earn @electric-sql/pglite@0.3.16
NETLIFY=true npm run build
PGLITE_MODULE=/tmp/ss-earn/node_modules/@electric-sql/pglite/dist/index.js TEST_DEVICE_BUILD=yes node --test tests/tiktok-earnings.test.mjs tests/device-production.test.mjs
```

O teste usa PostgreSQL em memória e simula a consulta de sessão ativa. O teste de concorrência com conexões independentes está em tests/desktop-sync.test.mjs e exige a branch Neon de desenvolvimento com a migração aplicada e TEST_PROFILE=yes.

## Publicação

Aplique a migração 035 antes da API em homologação. Valide o fluxo com o desktop, inclusive o aviso e o cancelamento. Depois aplique a migração em produção e publique a API e o aviso web antes de distribuir o desktop. Para reverter, restaure primeiro o código anterior. O rollback 035 exclui a tabela de ganhos e exige backup para recuperar o histórico.
