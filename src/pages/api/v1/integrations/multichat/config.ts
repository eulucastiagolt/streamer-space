import '../../../../../lib/local-env';
import type { APIRoute } from 'astro';
import { ttsAvailable } from '../../../../../lib/google-tts';

export const prerender = false;

export const GET: APIRoute = async () => {
  const twitch = process.env.STREAMER_SPACE_OFFICIAL_TWITCH_CLIENT_ID?.trim() ?? '';
  return Response.json({
    youtube: Boolean(process.env.STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY?.trim()),
    twitchClientId: /^[A-Za-z0-9]{1,80}$/.test(twitch) ? twitch : null,
    spotifyClientId: null,
    googleTtsFree: await ttsAvailable(),
    googleTtsExtendedLocales: true,
  }, { headers: { 'Cache-Control': 'no-store' } });
};
