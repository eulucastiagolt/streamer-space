import { campaignSecret, lockedAccount } from './trial-orders.ts';
import { billing, billingAvailable, sellingPro } from './billing.ts';
import { deviceAttemptAllowed, deviceDb } from './device-sessions.ts';
import { webAccountIssuer } from './streamer-account.ts';
import { desktopOrigin } from './desktop-origin.ts';

export const campaignPattern = /^(?!signup$)[a-z0-9_-]{1,128}$/;
export type TrialState = {
  status: number;
  enabled?: boolean;
  verified?: boolean;
  pending?: boolean;
  legacy?: boolean;
  trial?: { source: string; name: string; endMs: number };
  offer?: { id: string; name: string; days: number; endMs: number };
};

export function parameters(id: string) {
  const issuer = webAccountIssuer();
  if (!issuer) throw Error('Emissor indisponível');
  const aliases = JSON.parse(process.env.STREAMER_ACCOUNT_ALIASES || '{}');
  const subject = Object.keys(aliases).find((key) => aliases[key] === id) ?? id;
  if (Object.hasOwn(aliases, id)) throw Error('Conta inválida');
  return [id, issuer, subject];
}

export const trialQuery = 'SELECT ss_trial_state($1,$2,$3,$4,$5,$6,$7) AS result';

export async function trialState(id: string, sessionId?: string): Promise<TrialState> {
  if (!process.env.STREAMER_ACCOUNTS_DATABASE_URL || !webAccountIssuer()) return { status: 200 };
  const [row] = await deviceDb().query(trialQuery, [...parameters(id), 'read', false, null, sessionId ?? null]);
  return row.result;
}

export function campaignsAvailable(url: URL, dev: boolean) {
  return sellingPro(url, dev) && !!campaignSecret(dev) && process.env.STREAMER_TRIAL_SUBSCRIPTIONS === 'true';
}

export async function previewTrial(id: string, campaign: string): Promise<TrialState> {
  const [row] = await deviceDb().query(trialQuery, [...parameters(id), 'preview', false, campaign, null]);
  return row.result;
}

export async function signupTrial(id: string, url: URL, sessionId?: string) {
  return activateSignupTrial(id, url, await trialState(id, sessionId), sessionId);
}

export async function activateSignupTrial(id: string, url: URL, state: TrialState, sessionId?: string) {
  const dev = import.meta.env?.DEV === true;
  if (!state.pending || !desktopOrigin(url, dev) || !billingAvailable(url, dev)) return state;
  if (!(await deviceAttemptAllowed('trial:' + id, 12))) return state;
  return lockedAccount(id, async (client) => {
    const paid = !!(await billing(url, dev, id).status()).active;
    const { rows } = await client.query(trialQuery, [
      ...parameters(id),
      sessionId ? 'desktop' : 'web',
      paid,
      null,
      sessionId ?? null,
    ]);
    return rows[0].result as TrialState;
  });
}

export type BillingState = Awaited<ReturnType<ReturnType<typeof billing>['status']>>;

export function desktopPlan(grant: boolean, state: TrialState, billingState?: BillingState, now = Date.now()) {
  if (state.status === 401) return { plan: 'free' as const };
  const paid = billingState?.plans.find((item) => item.active)?.active;
  if (paid && (paid.cancelsAtPeriodEnd || 'campaign' in paid)) {
    const proRemainingMs = Date.parse(paid.currentPeriodEnd) - now;
    if (proRemainingMs > 0) return { plan: 'pro' as const, proRemainingMs };
  } else if (paid) return { plan: 'pro' as const };
  if (grant) return { plan: 'pro' as const };
  if (state.trial && state.trial.endMs > now)
    return {
      plan: 'pro_trial' as const,
      trialRemainingMs: state.trial.endMs - now,
      ...(state.trial.source === 'signup' && { trialSource: 'signup' as const }),
    };
  const offer = state.offer;
  if (billingState && !billingState.blocked && !billingState.open && offer && offer.endMs > now)
    return {
      plan: 'free' as const,
      proSubscriptionCampaign: { id: offer.id, days: offer.days, remainingMs: offer.endMs - now },
    };
  return { plan: 'free' as const };
}
