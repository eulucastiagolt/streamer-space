import { billing, localBilling } from './test-billing.ts';

type Grant = { until: string | null } | null | undefined;

// undefined denotes a failed or unavailable benefit lookup, null a confirmed absence.
export async function accountPlan(id: string, grant: Grant, url: URL, dev: boolean) {
  if (grant) return 'pro';
  if (localBilling(url, dev)) {
    try {
      if ((await billing(url.origin, id).status()).active) return 'pro';
    } catch {
      return null;
    }
  }
  // The site currently offers only partnership benefits outside the sandbox.
  return grant === undefined ? null : 'free';
}
