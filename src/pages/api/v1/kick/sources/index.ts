import { listKickSources, registerKickSource } from '../../../../../lib/kick-source-endpoints';

export const prerender = false;

export const GET = listKickSources;
export const POST = registerKickSource;
