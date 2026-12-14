import { billingReference, stripeBilling } from './billing.ts';
import { isAdmin } from './partnerships.ts';
import { proPlans } from './pro-plans.ts';

type Account = { id: string; display_name: string };
type Checkouts = Awaited<ReturnType<ReturnType<typeof stripeBilling>['sessions']>>;

const states = new Map(Object.entries({
  active: 'Ativa', canceled: 'Cancelada', past_due: 'Em atraso', unpaid: 'Não pago',
  trialing: 'Em teste', paused: 'Pausada', incomplete: 'Pendente', incomplete_expired: 'Expirada',
}));

export function reconcile(accounts: Account[], checkouts: Checkouts) {
  const refs = new Map(accounts.map(account => [billingReference(account.id), account]));
  const rows = [];
  for (const { session, plan, subscription } of checkouts) {
    const account = refs.get(session.client_reference_id ?? '');
    const base = {
      account: account?.id,
      name: account ? account.display_name || 'Sem nome' : 'Conta não vinculada',
      plan: proPlans[plan].name,
      checkout: session.id,
    };
    const open = session.status === 'open';
    rows.push({
      ...base, kind: 'Checkout', id: session.id, amount: session.amount_total ?? proPlans[plan].price,
      date: new Date((open ? session.expires_at : session.created) * 1000).toISOString(),
      label: open ? 'Expiração' : 'Criação',
      state: session.payment_status === 'paid' ? 'Pago' : session.status === 'expired' ? 'Expirado' : 'Pendente',
    });
    if (!subscription) continue;
    const active = subscription.status === 'active';
    rows.push({
      ...base, kind: 'Assinatura', id: subscription.id, amount: proPlans[plan].price,
      date: subscription.canceledAt ?? subscription.currentPeriodEnd,
      label: subscription.canceledAt ? 'Cancelamento' :
        active && !subscription.cancelsAtPeriodEnd ? 'Próxima cobrança' : 'Fim do período',
      state: states.get(subscription.status) ?? subscription.status,
    });
  }
  return rows;
}

export async function adminBilling(user: { id: string }, url: URL, dev: boolean, accounts: Account[]) {
  if (!await isAdmin(user)) throw Error('Acesso restrito');
  return reconcile(accounts, await stripeBilling(url, dev).sessions());
}
