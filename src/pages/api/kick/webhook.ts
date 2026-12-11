import type { APIRoute } from 'astro';
import { kickChat } from '../../../lib/kick-chat';

export const prerender = false;

export const POST: APIRoute = ({ request }) => kickChat.receive(request);
