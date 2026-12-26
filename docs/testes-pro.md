# Testes do Pro e desktop 1.159.23

## Implantação e ativação

1. Em uma branch isolada, configure as conexões de contas, benefícios e migração para o mesmo banco com os papéis atuais. Use uma conexão direta para a migração. Confira o emissor web, aliases, a conta Google de teste em `neon_auth.account`, a coluna `emailVerified` em `neon_auth."user"` e o envio pelo Resend. Use bancos distintos para Stripe teste e produção.
2. Aplique `npm run accounts:migrate` e implante o backend. A migração 038 deixa a tabela de ativação vazia. A proteção de ganhos é imediata e independente. A resposta restrita confirma a fila sem divulgar valores históricos, inclusive para clientes antigos. Planeje a comunicação da atualização antes de direcionar tráfego antigo ao backend.
3. Para homologação use o servidor Astro local com `STREAMER_BILLING_SANDBOX=true`, preços e chaves de teste e o encaminhamento da Stripe para `/api/trial-webhook`. Configure `STRIPE_TRIAL_WEBHOOK_SECRET` para teste ou `STRIPE_LIVE_TRIAL_WEBHOOK_SECRET` em produção. Assine os eventos `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` e `invoice.payment_failed`. Confirme que a chave permite consultar preços, sessões, faturas e assinaturas, criar clientes, autorizar cartões e criar e cancelar assinaturas.
4. Execute `node --env-file=.env.local scripts/activate-pro-trials.mjs --sandbox` apenas na branch de teste. Confira a captura das contas antigas. A ativação usa as assinaturas da Stripe e os direitos locais. Execute em janela sem alterações de checkout, pois não existe snapshot atômico entre Stripe e Postgres. O script precisa ler e bloquear a tabela de usuários durante a captura final. Repetir preserva o corte e o estado de suspensão.
5. Habilite `STREAMER_TRIAL_SUBSCRIPTIONS=true` no ambiente de teste. Sem essa chave, venda de Pro e segredo do webhook, as campanhas ficam indisponíveis. Confira os [testes gratuitos](https://docs.stripe.com/billing/subscriptions/trials/free-trials), a [autorização do cartão](https://docs.stripe.com/payments/checkout/save-and-reuse) e o [cancelamento programado](https://docs.stripe.com/billing/subscriptions/cancel) na conta Stripe usada pelo site. Se a conta ou versão da API não oferecer suporte, deixe a chave desligada. A duração aceita é de 1 a 730 dias.
6. Em `/admin/testes/`, crie uma campanha pausada e revise público e janela em UTC. Publique para entrar em vigor no início da janela. A conta vê os horários locais. O link público aponta para `/conta/?secao=faturamento&campanha=ID`. O retorno da Stripe prepara a confirmação explícita. Nenhum GET autoriza cobrança. A confirmação consulta o SetupIntent, o preço e a conta e revalida a campanha sob bloqueio. A data exibida antes da confirmação é uma previsão baseada no instante da página. A primeira cobrança segue a data confirmada pela Stripe.
7. Valide em dois dispositivos 1.159.23 com cartões de teste e relógios de teste da Stripe. Confira o login, a renovação e Atualizar conta. Confira o fim das 72 horas e a troca para pago com a sessão aberta. Abandone o checkout, troque de conta e encerre uma campanha antes da confirmação. Cancele no primeiro e no último dia, verifique a ausência de cobrança e repita após uma renovação paga. Teste também pagamento recusado, eventos atrasados e sincronização de histórico. Teste simultaneidade em conexões independentes do Neon. O PGlite serializa as consultas locais.
8. Distribua o desktop compatível e oriente os usuários antigos a atualizar. Só então execute o script com `--live` no ambiente de produção previamente migrado, com as variáveis de produção já carregadas. A ativação das campanhas é separada pelo sinalizador e pela publicação no painel. A rota local `/api/desktop/plan-items` do desktop usa o plano recebido pelo processo pai. O site não escreve as escolhas locais.

## Reconciliação e reversão

A autorização de cartão não inicia o teste. A confirmação grava pedido, consentimento, conta, preço e identidade antes do POST idempotente de assinatura. Um pedido pendente tem saldo zero. Rejeições definitivas liberam a tentativa. Em falha de comunicação, consulte Plano e faturamento. O webhook assinado e as consultas de situação conferem o estado atual da Stripe pelo cliente e pela chave `ss_order`. Uma fatura em aberto não estende o ciclo. A autorização expirada não é convertida em checkout pago.

Se um pedido permanecer pendente sem evento, confira os registros da Stripe, inclusive a chave de idempotência `trial-UUID`. Não crie outra assinatura. Se a Stripe confirmar que a criação não ocorreu e não houver solicitação em trânsito, a operação pode executar `SELECT ss_release_order('UUID')` com o identificador do pedido. Pedidos já confirmados são preservados.

Para suspender, desligue `STREAMER_TRIAL_SUBSCRIPTIONS` e aplique `db/rollback/038-pro-trials.sql`. Mantenha a leitura dos saldos, os segredos, o webhook, os cancelamentos e a restrição do histórico. Não remova tabelas nem reinstale uma versão que exponha totais. Para retomar o mesmo corte após revisão, execute `UPDATE ss_trial_release SET enabled=true WHERE singleton`. Encerrar uma campanha não altera contratos já confirmados.

## Identidade e retenção

A conta usa o emissor e o identificador do Neon, inclusive aliases. A chave antifraude é o resumo SHA-256 do provedor e do identificador estável do Google vinculado à conta. Vínculos distintos da mesma conta compartilham a concessão. O código de e-mail é complementar e expira em dez minutos. Não basta conhecer o endereço. Contas Google independentes da mesma pessoa não são detectáveis por esse método. Os limites são por conta, sem penalizar IPs compartilhados.

Siga [a operação de privacidade](privacidade-operacao.md) para excluir uma conta. Confirme a situação das cobranças e pedidos pendentes antes de remover o login. O comprovante complementar de e-mail é removido com o perfil. Remova também a elegibilidade antiga em `ss_trial_legacy`. Os registros de concessão e de unicidade não sofrem exclusão em cascata. Para detectar recriação, preserve apenas o vínculo pseudonimizado por origem e a evidência mínima necessária segundo o critério aprovado. Separe os dados contratuais da Stripe. Antes de produção, defina com o responsável pela privacidade a justificativa, os prazos, o expurgo, os acessos e o tratamento de backups. A migração não estabelece prazo indefinido nem executa expurgo automático. Remover a chave de identidade elimina a proteção contra novo cadastro com o mesmo provedor.

## Validação local

```sh
npm install --prefix /tmp/ss-pro-db @electric-sql/pglite@0.3.16
NETLIFY=true npm run build
PGLITE_MODULE=/tmp/ss-pro-db/node_modules/@electric-sql/pglite/dist/index.js TEST_DEVICE_BUILD=yes node --experimental-strip-types --test tests/pro-trials.test.mjs tests/tiktok-earnings.test.mjs tests/device-production.test.mjs tests/web-login-production.test.mjs
```

A suíte usa PostgreSQL local, sessões simuladas e respostas simuladas da Stripe. A homologação real continua separada.
