# Programa de parceiros

## Ativação

1. Aplique a migração `032-partner-program.sql` no banco de benefícios após a 031 e depois as migrações `033-end-partner-program.sql` e `034-reactivate-partner.sql`. A função agendada, o checkout e o painel precisam acessar o mesmo banco via `STREAMER_BENEFITS_DATABASE_URL`.
2. Habilite o Stripe Connect para contas Express brasileiras com a capacidade de transferências. A chave da plataforma precisa criar contas e links, consultar pagamentos, faturas e contas, além de consultar e criar transferências.
3. Configure um webhook **da plataforma** em `https://streamerspace.com.br/api/partner-webhook` para `invoice.paid`, `charge.refunded` e `charge.dispute.created`. Salve o segredo de assinatura em `STRIPE_LIVE_PARTNER_WEBHOOK_SECRET` nas funções do Netlify. Use `STRIPE_PARTNER_WEBHOOK_SECRET` no ambiente local com a Stripe de testes.
4. Confira se a função agendada `partner-commissions` está habilitada na publicação de produção. A cada cinco minutos ela busca até cinco faturas pendentes com conta conectada. Em desenvolvimento o webhook tenta processar a fatura diretamente. Para testar após verificar a conta, reenvie o evento.
5. Em Parceiros, vincule a conta correta antes de divulgar o cupom. O vínculo é único e permanente pelo painel. Selecione a comissão e sua frequência. Use Criar cupom para gerar um desconto de assinatura ou associe um cupom existente ainda sem parceiro em Editar cupom. Cupons de acesso Pro não geram comissões.
6. Na conta vinculada, abra Programa de parceiros e conclua o cadastro no Stripe. Antes de ativar em produção, valide no modo de teste uma compra de outra conta, um reenvio do evento, uma renovação e um reembolso.

## Regras

O checkout registra o parceiro do cupom, o percentual e a frequência na assinatura. Alterações só afetam novos checkouts. A indicação para ganhar dias de Pro é independente. A conta vinculada não recebe comissão sobre suas próprias assinaturas. Sem conta vinculada no início do checkout, a venda não gera comissão.

O cálculo usa o líquido da transação de saldo da cobrança em BRL, após o desconto e as taxas registradas nessa transação, arredondado ao centavo. Custos posteriores de Connect ou saque não entram na base. Cada fatura gera no máximo uma comissão. A transferência para o saldo da conta conectada aguarda a liberação pelo Stripe. O depósito bancário segue o calendário do Stripe.

Consulte as últimas 30 comissões em Detalhes do parceiro. Reembolsos e contestações exigem revisão no Stripe. Uma transferência já efetuada não é estornada automaticamente. Falhas de processamento voltam à fila. Verifique os logs da função e as entregas do webhook em caso de atraso.

Para interromper novos repasses sem parar o registro de faturas, suspenda a função agendada. Preserve os registros e confira as transferências pelo grupo `ss_commission_<id da fatura>` antes de intervir manualmente.

## Encerramento e reativação

Em Parceiros → Detalhes → Remover do programa, confirme a remoção. O painel mantém o vínculo para auditoria e reativação. A conta perde acesso ao programa. Cupons e licenças Pro continuam válidos. Pagamentos e renovações a partir do segundo do encerramento não geram comissão. Faturas pagas antes continuam elegíveis mesmo se o aviso chegar depois. Se o parceiro ainda não concluiu o cadastro no Stripe, confira os valores pendentes antes de encerrar o acesso.

Em Parceiros → Detalhes, ajuste o percentual e clique em Reativar parceria. A conta recupera o acesso e mantém o vínculo com o Stripe. O novo percentual vale para novas assinaturas. Renovações seguem a regra original. Pagamentos durante qualquer período inativo ficam excluídos mesmo com entrega tardia do webhook.
