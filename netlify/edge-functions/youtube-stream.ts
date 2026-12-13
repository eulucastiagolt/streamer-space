import { youtubeIntegration } from '../../src/lib/youtube-integration.ts';

declare const Netlify: { env: { get(name: string): string | undefined } };

export default async (request: Request) => {
  const env = {
    STREAMER_ACCOUNT_ALIASES: Netlify.env.get('STREAMER_ACCOUNT_ALIASES'),
    STREAMER_AUTH_ISSUER: Netlify.env.get('STREAMER_AUTH_ISSUER'),
    STREAMER_AUTH_AUDIENCE: Netlify.env.get('STREAMER_AUTH_AUDIENCE'),
    STREAMER_AUTH_JWKS_URL: Netlify.env.get('STREAMER_AUTH_JWKS_URL'),
    STREAMER_DEVICE_JWT_SECRET: Netlify.env.get('STREAMER_DEVICE_JWT_SECRET'),
    STREAMER_ACCOUNTS_DATABASE_URL: Netlify.env.get('STREAMER_ACCOUNTS_DATABASE_URL'),
    STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY: Netlify.env.get('STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY'),
  };
  return youtubeIntegration(request, 'stream', env);
};

export const config = {
  path: '/api/v1/integrations/youtube/liveChat/messages/stream',
  method: 'GET',
  onError: 'bypass',
};
