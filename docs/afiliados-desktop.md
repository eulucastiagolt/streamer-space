# Prompt para o agente do aplicativo

Implemente uma seção **Minha conta → Afiliados** no desktop do Streamer Space usando o design do app. Permita consultar, copiar e aplicar códigos e ativar recompensas sem abrir o navegador. Reutilize o cliente HTTP, a origem configurada por ambiente e a sessão do dispositivo de /api/v1/account/me. Use Authorization: Bearer com o access token atual. Não envie ID de conta, cookies, chaves ou refresh token para a API de afiliados. Não registre tokens ou códigos nos logs.

## Consulta

GET /api/v1/account/referrals retorna diretamente este formato. Os valores são ilustrativos.

```json
{
  "code": "ABCDEF123456",
  "link": "https://streamerspace.com.br/?ref=ABCDEF123456",
  "registrations": 12,
  "subscribers": 3,
  "earnedDays": 21,
  "availableDays": 7,
  "proUntil": null,
  "campaign": { "name": "Indique amigos", "daysPerSubscription": 7 },
  "appliedCode": null,
  "referralPending": false,
  "referralConverted": false
}
```

- Mostre link e código próprios com botões de copiar e feedback. Use o link retornado sem reconstruí-lo. Ele guarda a indicação por 90 dias no navegador e a vincula à conta após login.
- Mostre contas vinculadas únicas (registrations, inclusive contas existentes) e quantas fizeram a primeira assinatura paga (subscribers, sem renovações). Não rotule como assinaturas atualmente ativas. A confirmação pode demorar.
- Mostre campanha e dias por conversão. Se campaign for null, ainda é possível indicar, sem prometer bônus. A campanha é definida ao iniciar o checkout e os dias só são creditados após pagamento confirmado.
- Exiba dias ganhos, saldo disponível e proUntil (ISO 8601 em horário local ou null se não há Pro ativo por indicação). O plano efetivo vem de /api/v1/account/me.
- Consulte ao abrir, ao atualizar manualmente e após ações. Evite polling. Descarte dados ao sair ou trocar de conta. Inclua estados de carregamento, vazio e erro.

## Ações

POST /api/v1/account/referrals com Content-Type: application/json. Sucesso HTTP 200 com {"ok":true}. Depois consulte novamente.

- Em Plano e faturamento, antes de abrir o checkout, permita informar um código de indicação separado de cupons. Mostre appliedCode (código de quem indicou o usuário ou null). Envie {"action":"link","code":"ABCDEF123456"} após confirmação. Normalize espaços externos e caixa, valide 12 caracteres hexadecimais. Avise antes de substituir uma indicação. Desabilite se referralPending ou referralConverted. O servidor faz a verificação definitiva. Aguardar sucesso antes de prosseguir com a indicação.
- Para ativar todo o saldo, confirme a quantidade com o usuário e envie {"action":"redeem"}. Exige saldo positivo, plano grátis e nenhum checkout em aberto ou bloqueio. Atualize também /api/v1/account/me e recarregue os recursos do plano. Não há renovação automática.
- Durante o envio bloqueie duplo clique. Após falha de rede, consulte o estado antes de repetir qualquer alteração.

## Erros e testes

Leia error.code. Em 401 authentication_required, use a renovação normal de sessão e solicite login se necessário. Trate 400 invalid_code ou invalid_request, 415 json_required, 409 referral_locked (assinatura ou checkout impede alteração), code_not_applied (código próprio, desconhecido ou vínculo bloqueado), redemption_locked (plano ou checkout incompatível), no_days_available (sem saldo), 503 billing_unavailable ou referrals_unavailable (indisponível, tente mais tarde). Se a rota retornar 404, indique indisponibilidade e não invente métricas.

Teste os estados com e sem campanha, cópia, aplicação, troca e rejeição de código, resgate, atualização de plano, sessão expirada e troca de usuário. Rode os testes e o build do app e informe o resultado. Não distribua antes de validar a API em produção.
