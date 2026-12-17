import type { APIRoute } from 'astro';
import en from '../../../data/gifts/en.json?raw';
import es from '../../../data/gifts/es.json?raw';
import pt from '../../../data/gifts/pt.json?raw';
import ptBR from '../../../data/gifts/pt-BR.json?raw';
import { resolveGiftLocale } from '../../lib/gift-catalog.mjs';

export const prerender = false;

const catalogs: Record<string, string> = { en, es, pt, 'pt-BR': ptBR };

export const GET: APIRoute = ({ url }) => {
  const requested = url.searchParams.getAll('locale');
  const locale = resolveGiftLocale(requested.length === 1 ? requested[0] : null);
  return new Response(catalogs[locale], {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Language': locale,
      'Cache-Control': 'public, max-age=60',
      'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=300',
      'Netlify-Vary': 'query=locale',
    },
  });
};
