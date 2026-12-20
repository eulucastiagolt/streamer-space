# Comissões de parceiros

## Proposta

Usar Stripe Connect para comissionar streamers que indicam assinantes do Streamer Space Pro. No painel **Parceiros**, associar cada streamer à sua conta conectada na Stripe e definir a regra de comissão.

O cupom define o desconto do cliente e identifica o parceiro vinculado à venda. O Streamer Space continua responsável pela cobrança da assinatura. O parceiro conclui o cadastro e a verificação da conta conectada antes de receber repasses.

## Exemplo para discussão

| Item | Valor |
| --- | --- |
| Mensalidade do Pro | R$ 49,90 |
| Cupom do parceiro | 20% de desconto |
| Valor pago pelo assinante | R$ 39,92 |
| Comissão ilustrativa de 10% sobre o valor pago | R$ 3,99 |

O exemplo usa o total pago após o desconto como base, antes de descontar taxas. Os percentuais são ilustrativos.

## Decisões em aberto

- Percentual por parceiro e possibilidade de regras diferentes por plano.
- Base de cálculo sobre o valor pago após o cupom ou sobre o valor líquido após taxas.
- Comissão somente na primeira cobrança ou também nas renovações pagas. O plano anual tem renovação anual.
- Regra de atribuição quando a pessoa chega por um link de indicação e usa um cupom de outro parceiro.
- Prazo e frequência dos repasses, incluindo tratamento de reembolsos e contestações.

## Referências

- [Stripe Connect e assinaturas](https://docs.stripe.com/connect/subscriptions)
- [Recursos de repasse do Stripe Connect no Brasil](https://stripe.com/br/connect/features)
