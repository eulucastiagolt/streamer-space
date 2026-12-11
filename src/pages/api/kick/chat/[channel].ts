import type { APIRoute } from 'astro';
import { kickChat } from '../../../../lib/kick-chat';

export const prerender = false;

export const GET: APIRoute = ({ request, params }) => kickChat.poll(request, params.channel ?? '');
