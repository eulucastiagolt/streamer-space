import { billing, billingAvailable } from './billing.ts';

type Grant = { until: string | null } | null | undefined;

// undefined denotes a failed or unavailable benefit lookup, null a confirmed absence.
export async function accountPlan(id: string, grant: Grant, url: URL, dev: boolean) {
  if (grant) return 'pro';
  if (billingAvailable(url, dev)) {
    try {
      if ((await billing(url, dev, id).status()).active) return 'pro';
    } catch {
      return null;
    }
  }
  return grant === undefined ? null : 'free';
}
