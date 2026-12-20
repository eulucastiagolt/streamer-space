import type { APIRoute } from 'astro';
import { currentWebAccount } from '../../../lib/streamer-web-login';
import { protectedForm } from '../../../lib/privacy';
import { ConnectNotEnabled, stripeBilling } from '../../../lib/billing';
import { onboarding } from '../../../lib/partner-program';
import { recentLogin } from '../../../lib/recent-login';

export const prerender = false;
export const POST: APIRoute = async context => {
  const user = await currentWebAccount(context.session);
  if (!user?.emailVerified || !user.email || !await protectedForm(context,'partner-'+user.id)) return new Response(null,{status:403});
  if (!recentLogin(user)) return context.redirect('/conta/parceiros/?cadastro=login',303);
  try {
    const url = await onboarding(stripeBilling(context.url,import.meta.env.DEV),user.id,context.url.origin,user.email);
    return new Response(null,{ status:303,headers:{Location:url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'} });
  } catch (error) {
    if (error instanceof ConnectNotEnabled) return context.redirect('/conta/parceiros/?cadastro=connect',303);
    return context.redirect('/conta/parceiros/?cadastro=erro',303);
  }
};
