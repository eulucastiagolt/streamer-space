import type { APIRoute } from 'astro';
import { stripeBilling } from '../../lib/billing';
import { readBody } from '../../lib/request-body';
import { signedEvent } from '../../lib/partner-commissions';
import { deviceDb } from '../../lib/device-sessions';
import { campaignSecret, reconcileOrder, type Order } from '../../lib/trial-orders';

export const prerender = false;
export const POST: APIRoute = async ({ request, url }) => {
  const dev = import.meta.env.DEV;
  const secret = campaignSecret(dev);
  if (!secret) return new Response(null, { status: 503 });
  const body = await readBody(request, 524288);
  const event = body && signedEvent(body, request.headers.get('stripe-signature') ?? '', secret);
  if (!event || event.account || event.livemode !== !dev) return new Response(null, { status: 400 });
  try {
    const object = event.data.object;
    const invoice = event.type.startsWith('invoice.');
    const source = invoice ? object.parent?.subscription_details : object;
    const key = source?.metadata?.ss_order;
    if (key && (invoice || event.type.startsWith('customer.subscription.'))) {
      const [row] =
        await deviceDb()`SELECT t.*,c.days FROM ss_pro_trials t JOIN ss_pro_campaigns c ON c.id=t.source
        WHERE t.id=${key} AND t.live=${!dev} AND t.customer_id=${object.customer}`;
      if (!row) return new Response(null, { status: 400 });
      await reconcileOrder(stripeBilling(url, dev), row as Order, invoice ? source.subscription : object.id);
    }
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
};
