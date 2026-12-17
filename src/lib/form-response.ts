import type { APIContext } from 'astro';
import { recentLogin } from './recent-login';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

export function sessionForm(request: Request) {
  return request.headers.get('X-Session-Form') === '1';
}

export function formError(status: number, message?: string) {
  return new Response(message ?? null, {
    status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

export function formSessionError(request: Request, account: { id: string; authenticatedAt?: number } | null, requireRecent = false) {
  const owner = request.headers.get('X-Form-Account');
  if (!account && owner) return formError(401);
  if (owner !== null && owner !== (account?.id ?? '')) return formError(412);
  if (account && requireRecent && !recentLogin(account)) return formError(428);
}

export function formRedirect({ request, redirect }: APIContext, location: string, message?: string) {
  if (sessionForm(request)) {
    return message ? formError(422, message) : Response.json({ location }, { headers });
  }
  const response = redirect(location, 303);
  response.headers.set('Cache-Control', headers['Cache-Control']);
  return response;
}
