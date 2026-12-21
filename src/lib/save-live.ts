import { changeLive } from './tiktok-live';
import { accountPlan } from './account-plan';
import { benefit } from './partnerships';

export async function saveLive(id: string, url: URL, username: unknown, revision: unknown, confirmEarningsReset: unknown) {
  const grant = await benefit(id).catch(() => undefined);
  const plan = await accountPlan(id, grant, url, import.meta.env.DEV);
  return changeLive(id, username, revision, plan, undefined, confirmEarningsReset === true);
}
