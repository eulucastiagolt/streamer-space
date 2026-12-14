import '../../../../../lib/local-env';
import type { APIRoute } from 'astro';
import { synthesize } from '../../../../../lib/google-tts';

export const prerender = false;
export const POST: APIRoute = ({ request }) => synthesize(request);
