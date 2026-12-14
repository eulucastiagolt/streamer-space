import '../../../../../../../lib/local-env';
import type { APIRoute } from 'astro';
import { youtubeIntegration } from '../../../../../../../lib/youtube-integration';

export const prerender = false;

export const GET: APIRoute = ({ request }) => youtubeIntegration(request, 'stream');
