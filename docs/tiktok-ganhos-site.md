# Ganhos estimados do TikTok com câmbio histórico

## Integração do desktop

Use a autenticação de dispositivo e a revisão do perfil atuais. Envie o acumulado de diamantes de cada sessão e dia de Brasília. Grave na fila local a primeira cotação disponível para esse dia em milionésimos de real por dólar. Com dólar a R$ 5,68, envie usdBrlMicros igual a 5680000. Preserve essa cotação em reenvios e reinícios. Ao atravessar a meia-noite, crie uma entrada para o novo dia. Não atribua a cotação de hoje a uma fila antiga.

```http
POST /api/v1/account/tiktok-live/earnings HTTP/1.1
Authorization: Bearer <token-do-dispositivo>
Content-Type: application/json

{"username":"canal","revision":2,"entries":[{"sessionId":"live-abc","date":"2026-12-21","coins":100,"usdBrlMicros":5680000}]}
```

A partir do desktop 1.159.23, o HTTP 200 confirma a fila inclusive quando o histórico está bloqueado. No Grátis, com ou sem entradas, a resposta é restrita.

```json
{"date":"2026-12-21","usdMicrosPerCoin":3900,"historyLocked":true}
```

Resposta para uma conta Pro paga ou em teste com apenas essa entrada em 21/12/2026

```json
{"date":"2026-12-21","usdMicrosPerCoin":3900,"dayCents":222,"monthCents":222,"yearCents":222,"dayCoins":100,"monthCoins":100,"yearCoins":100}
```

Use os campos de centavos de real diretamente no dia, mês e ano. O servidor calcula por sessão e dia `round(usdBrlMicros × usdMicrosPerCoin / 1000000)`, multiplica pelos diamantes, soma o período e arredonda a soma dividida por 10000. Todas as metades arredondam para cima. O câmbio fica fixo e a taxa em dólares por diamante é centralizada no site. Uma mudança nessa taxa recalcula as estimativas com câmbio conhecido.

Para os dólares, use `round(coins × usdMicrosPerCoin / 10000)` centavos sobre o total do período. Guarde a última taxa recebida para cálculo local da live, com padrão inicial de 3900. Mostre o aviso “O valor pode variar conforme as missões. Confirme o total no painel do TikTok.”

Para filas antigas sem câmbio identificado, mantenha microsPerCoin original. A API aceita esse campo legado em vez de usdBrlMicros. Se ambos vierem, usdBrlMicros prevalece na primeira gravação. Reenvios só aumentam a quantidade. Registros antigos sem câmbio separado preservam os reais originais. Não infira a taxa pela data da live ou pelo valor monetário.

Envie entries vazio para consultar. Limites de 100 entradas, 32 KiB, 30 solicitações por minuto e 1000 a 100000000 para usdBrlMicros inteiro. Em 409 confira a revisão antes de reenviar. Não use estimativas para pagamentos ou permissões.

## Publicação e reversão

Aplique 036 após 035 e antes do código novo. Para reverter o câmbio, preserve a proteção do histórico da versão 1.159.23 e execute o rollback 036 somente com código compatível. A coluna fica arquivada até a reaplicação da migração. O valor por diamante compatível com o código antigo continua preenchido.

## Validação local

```sh
npm install --prefix /tmp/ss-earn @electric-sql/pglite@0.3.16
NETLIFY=true npm run build
PGLITE_MODULE=/tmp/ss-earn/node_modules/@electric-sql/pglite/dist/index.js TEST_DEVICE_BUILD=yes node --test tests/tiktok-earnings.test.mjs tests/device-production.test.mjs
```

O teste usa PostgreSQL em memória e simula a consulta de sessão ativa. O teste de concorrência com conexões independentes está em tests/desktop-sync.test.mjs e exige a branch Neon de desenvolvimento com a migração aplicada e TEST_PROFILE=yes.
