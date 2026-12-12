import { billingReference, localBilling, type Checkout, type Subscription } from './test-billing.ts';
import { isAdmin } from './partnerships.ts';
import { proPlans } from './pro-plans.ts';

type Account = { id:string; display_name:string };
type Order = Checkout & { dueDate?:string; createdAt:string; paidAmount?:number };
type Contract = Subscription & { nextChargeAt?:string; amount:number; updatedAt:string };
const states = new Map(Object.entries({
  PAID:'Pago', ACTIVE:'Ativa', CANCELLED:'Cancelada', CANCELED:'Cancelada', PENDING:'Pendente',
  EXPIRED:'Expirado', FAILED:'Falhou', REFUNDED:'Reembolsado', PAST_DUE:'Em atraso',
  OVERDUE:'Em atraso', UNPAID:'Não pago', TRIALING:'Em teste', PAUSED:'Pausada'
}));

export function reconcile(accounts:Account[], orders:Order[], contracts:Contract[], env=process.env, now=Date.now()) {
  const refs = new Map<string,Account>();
  for (const account of accounts) for (const plan of ['monthly','annual'] as const)
    refs.set(billingReference(account.id,plan),account);
  const rows = [];
  for (const order of orders) {
    const plan = order.externalId?.startsWith('ss-monthly-') ? 'monthly' : 'annual';
    const product = plan==='monthly' ? env.ABACATE_MONTHLY_ID : env.ABACATE_ANNUAL_ID;
    if (!/^ss-(monthly|annual)-[a-f0-9]{32}$/.test(order.externalId) || !product ||
      order.devMode!==true || order.items?.length!==1 || order.items[0].id!==product || order.items[0].quantity!==1) continue;
    const account = refs.get(order.externalId);
    const base = { account:account?.id, name:account ? account.display_name || 'Sem nome' : 'Conta não vinculada', plan:proPlans[plan].name, checkout:order.id };
    const due = order.dueDate;
    const cutoff = due && Date.parse(due.length===10 ? due+'T23:59:59.999-03:00' : due);
    const late = order.status==='PENDING' && !!cutoff && cutoff<now;
    rows.push({...base, kind:'Checkout', id:order.id, amount:order.paidAmount ?? order.amount,
      date:due || order.createdAt, label:due?'Vencimento':'Criação',
      state:late?'Em atraso':states.get(order.status) ?? order.status});
    for (const sub of contracts.filter(s=>s.checkoutId===order.id && s.devMode===true)) {
      const active = sub.status==='ACTIVE';
      rows.push({...base, kind:'Assinatura', id:sub.id, amount:sub.amount,
        date:active ? sub.nextChargeAt || sub.currentPeriodEnd : sub.updatedAt,
        label:active ? sub.nextChargeAt?'Próxima cobrança':'Fim do período':'Atualização',
        state:states.get(sub.status) ?? sub.status});
    }
  }
  return rows;
}

export async function adminBilling(user:{id:string}, url:URL, dev:boolean, accounts:Account[]) {
  if (!isAdmin(user) || !localBilling(url,dev)) throw Error('Acesso restrito');
  const key=process.env.ABACATE_PAY_API_KEY;
  if (!key?.startsWith('abc_dev_') || !process.env.ABACATE_MONTHLY_ID || !process.env.ABACATE_ANNUAL_ID)
    throw Error('Configure o sandbox');
  const signal=AbortSignal.timeout(12000);
  async function list<T>(path:string) {
    const rows:T[]=[];
    let after='';
    const seen=new Set<string>();
    do {
      const query=new URLSearchParams({limit:'100'});
      if(after) query.set('after',after);
      const result=await fetch('https://api.abacatepay.com/v2/subscriptions/'+path+'?'+query,{
        headers:{Authorization:'Bearer '+key},redirect:'error',signal
      });
      if(!result.ok) throw Error('Falha de consulta');
      const {data,error,pagination}=await result.json();
      if(error || !Array.isArray(data) || typeof pagination?.hasMore !== 'boolean') throw Error('Resposta inválida');
      rows.push(...data);
      if(!pagination.hasMore) break;
      after=pagination.next;
      if(!after || seen.has(after)) throw Error('Paginação incompleta');
      seen.add(after);
    } while(after);
    return rows;
  }
  const [orders,contracts]=await Promise.all([list<Order>('checkouts/list'),list<Contract>('list')]);
  return reconcile(accounts,orders,contracts);
}
