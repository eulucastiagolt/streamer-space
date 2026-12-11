import type { APIRoute } from 'astro';

export const prerender = false;

export const GET: APIRoute = () => {
  const twitch = process.env.STREAMER_SPACE_OFFICIAL_TWITCH_CLIENT_ID?.trim() ?? '';
  const spotify = process.env.STREAMER_SPACE_OFFICIAL_SPOTIFY_CLIENT_ID?.trim() ?? '';
  return Response.json({
    youtube: Boolean(process.env.STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY?.trim()),
    twitchClientId: /^[A-Za-z0-9]{1,80}$/.test(twitch) ? twitch : null,
    spotifyClientId: /^[A-Fa-f0-9]{32}$/.test(spotify) ? spotify : null,
  }, { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60' } });
};
