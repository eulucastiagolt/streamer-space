import { trialState } from '../../../../../lib/pro-trials';
import { benefit } from '../../../../../lib/partnerships';
import { accountPlan } from '../../../../../lib/account-plan';
import type { APIRoute } from 'astro';
import { streamerIdentity } from '../../../../../lib/streamer-account';
import { deviceAttemptAllowed } from '../../../../../lib/device-sessions';
import { readBody } from '../../../../../lib/request-body';
import { syncEarnings } from '../../../../../lib/tiktok-earnings';
import '../../../../../lib/local-env';

export const prerender = false;

export const POST: APIRoute = async ({ request, url }) => {
  const headers = { 'Cache-Control': 'private, no-store' };
  const error = (status: number, code: string) => Response.json({ error: { code } }, { status, headers });
  try {
    const account = await streamerIdentity(request);
    if (!account || !('sessionId' in account)) return error(401, 'authentication_required');
    if (!(await deviceAttemptAllowed('earnings:' + account.id, 30))) return error(429, 'rate_limited');
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return error(422, 'invalid_earnings');
    const raw = await readBody(request, 32768);
    if (!raw) return error(422, 'invalid_earnings');
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      return error(422, 'invalid_earnings');
    }
    const trials = await trialState(account.id, String(account.sessionId));
    if (trials.status !== 200) return error(401, 'authentication_required');
    const { status, body } = await syncEarnings(account.id, input);
    if (status === 200 && 'date' in body) {
      const grant = await benefit(account.id).catch(() => undefined);
      const plan = await accountPlan(account.id, grant, url, import.meta.env.DEV, trials).catch(() => null);
      if (plan !== 'pro')
        return Response.json(
          { date: body.date, usdMicrosPerCoin: body.usdMicrosPerCoin, historyLocked: true },
          { headers },
        );
    }
    return Response.json(body, { status, headers });
  } catch {
    return error(503, 'earnings_unavailable');
  }
};
