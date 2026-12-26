import { billing, billingReference, stripeBilling, StripeRejected } from './billing.ts';
import { checkoutOrigin, proPlans, type ProPlan } from './pro-plans.ts';
import { campaignsAvailable, parameters, trialQuery } from './pro-trials.ts';
import { lockedAccount, reconcileOrder, type Order } from './trial-orders.ts';
import { saveStripeCustomer, stripeCustomer } from './stripe-customers.ts';
import { deviceDb } from './device-sessions.ts';

type Setup = {
  id: string;
  livemode: boolean;
  mode: string;
  status: string;
  url: string;
  customer: string;
  client_reference_id: string;
  metadata: Record<string, string>;
  setup_intent: { status: string; customer: string; payment_method: string };
};

export async function campaignCheckout(url: URL, id: string, campaign: string, plan: ProPlan, setup?: string) {
  const dev = import.meta.env?.DEV === true;
  if (!campaignsAvailable(url, dev)) throw Error('Campanhas indisponíveis');
  const stripe = stripeBilling(url, dev);
  const reference = 'trial-' + billingReference(id);
  const price = await stripe.verifiedPrice(plan);
  const back = url.origin + '/conta/faturamento/';
  const link = back + '?campanha=' + campaign;
  const result = await lockedAccount(id, async (client) => {
    const state = await billing(url, dev, id).status();
    if (state.active || state.blocked || state.open) throw Error('Assinatura existente');
    const {
      rows: [{ result: preview }],
    } = await client.query(trialQuery, [...parameters(id), 'preview', false, campaign, null]);
    if (!preview.offer) throw Error('Campanha indisponível');
    const customer =
      (await stripeCustomer(id, process.env)) ??
      (await saveStripeCustomer(id, await stripe.createCustomer(billingReference(id)), process.env));
    if (!setup) {
      const session = await stripe.request<Setup>(
        'checkout/sessions',
        'POST',
        new URLSearchParams({
          mode: 'setup',
          customer,
          currency: 'brl',
          'payment_method_types[0]': 'card',
          client_reference_id: reference,
          'metadata[campaign]': campaign,
          'metadata[price]': price,
          success_url: link + '&plano=' + plan + '&autorizacao={CHECKOUT_SESSION_ID}',
          cancel_url: link,
        }),
      );
      if (
        session.mode !== 'setup' ||
        session.customer !== customer ||
        session.livemode !== stripe.live ||
        new URL(session.url).origin !== checkoutOrigin
      )
        throw Error('Checkout inválido');
      return session.url;
    }
    if (!/^cs_(test|live)_[a-zA-Z0-9]+$/.test(setup)) throw Error('Checkout inválido');
    const session = await stripe.request<Setup>('checkout/sessions/' + setup + '?expand[]=setup_intent');
    const intent = session.setup_intent;
    if (
      session.id !== setup ||
      session.mode !== 'setup' ||
      session.livemode !== stripe.live ||
      session.client_reference_id !== reference ||
      session.customer !== customer ||
      session.status !== 'complete' ||
      session.metadata.campaign !== campaign ||
      session.metadata.price !== price ||
      intent.status !== 'succeeded' ||
      intent.customer !== customer ||
      !/^pm_[a-zA-Z0-9]+$/.test(intent.payment_method)
    )
      throw Error('Autorização inválida');
    const {
      rows: [{ result }],
    } = await client.query(trialQuery, [...parameters(id), 'subscribe', false, campaign, null]);
    if (result.status !== 200 || !result.order) throw Error('Campanha indisponível');
    const { rows } = await client.query(
      `UPDATE ss_pro_trials SET checkout_id=$2,customer_id=$3,plan=$4,
      price_id=$5,amount_cents=$6,live=$7,consent_at=clock_timestamp() WHERE id=$1 RETURNING *`,
      [result.order, setup, customer, plan, price, proPlans[plan].price, stripe.live],
    );
    return { order: { ...rows[0], days: result.days } as Order, method: intent.payment_method };
  });
  if (typeof result === 'string') return result;
  const { order, method } = result;
  let subscription;
  try {
    subscription = await stripe.request<{ id: string }>(
      'subscriptions',
      'POST',
      new URLSearchParams({
        customer: order.customer_id,
        'items[0][price]': price,
        trial_period_days: String(order.days),
        default_payment_method: method,
        collection_method: 'charge_automatically',
        'metadata[ss_order]': order.id,
        'metadata[ss_campaign]': campaign,
      }),
      'trial-' + order.id,
    );
  } catch (error) {
    if (error instanceof StripeRejected) await deviceDb()`SELECT ss_release_order(${order.id})`;
    throw error;
  }
  await reconcileOrder(stripe, order, subscription.id);
  return back + '?resultado=assinatura-confirmada';
}
