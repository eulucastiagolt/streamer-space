import type { APIRoute } from 'astro';
import { deliverFeedback } from '../../../lib/feedback-delivery';

export const prerender = false;

export const POST: APIRoute = context => deliverFeedback(context, true);
