import type { APIRoute } from 'astro';
import { promotionParam, rememberPromotion } from '../../../lib/promotion-code';

export const prerender = false;

export const GET: APIRoute = ({ request, url, cookies }) => {
  const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
  if (request.headers.get('X-Promotion-Capture') !== '1') return new Response(null, { status: 403, headers });
  const code = promotionParam(url);
  if (!code) return new Response(null, { status: 400, headers });
  rememberPromotion(cookies, url, code);
  return new Response(null, { status: 204, headers });
};
