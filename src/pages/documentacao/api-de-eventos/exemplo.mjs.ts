import type { APIRoute } from 'astro';
import example from '../../../examples/event-api.mjs?raw';

export const GET: APIRoute = () => new Response(example, {
  headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
});
