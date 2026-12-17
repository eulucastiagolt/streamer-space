import type { APIRoute } from 'astro';
import { desktopFeedbackGet, desktopFeedbackPost } from '../../../lib/desktop-feedback';
import '../../../lib/local-env';

export const prerender = false;
export const GET: APIRoute = desktopFeedbackGet;
export const POST: APIRoute = desktopFeedbackPost;
