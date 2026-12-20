import type { APIRoute } from 'astro';
import { stripeBilling } from '../../lib/billing';
import { readBody } from '../../lib/request-body';
import { recordCommission, settleCommission, signedEvent } from '../../lib/partner-commissions';

export const prerender = false;
export const POST: APIRoute = async ({request,url}) => {
  const dev = import.meta.env.DEV;
  const secret = dev ? process.env.STRIPE_PARTNER_WEBHOOK_SECRET : process.env.STRIPE_LIVE_PARTNER_WEBHOOK_SECRET;
  if (!secret) return new Response(null,{status:503});
  const body = await readBody(request,524288);
  const event = body && signedEvent(body,request.headers.get('stripe-signature') ?? '',secret);
  if (!event || event.account || event.livemode!==!dev) return new Response(null,{status:400});
  try {
    const stripe = stripeBilling(url,dev);
    await recordCommission(stripe,event.type,event.data.object);
    if (dev && event.type==='invoice.paid') {
      await settleCommission(stripe,event.data.object.id);
    }
    return new Response(null,{status:204});
  } catch {
    return new Response(null,{status:503});
  }
};
