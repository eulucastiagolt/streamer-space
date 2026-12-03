import type { APIRoute } from 'astro';
import { getReleaseCatalog } from '../../lib/releases';

export const prerender = false;

export const GET: APIRoute = async () => {
  try {
    return Response.json(await getReleaseCatalog(), {
      headers: {
        'Cache-Control': 'public, max-age=60',
        'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=60, stale-while-revalidate=60',
      },
    });
  } catch {
    return Response.json({ message: 'Versões temporariamente indisponíveis.' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' },
    });
  }
};
