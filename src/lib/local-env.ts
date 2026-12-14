import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Vite can reload the dev server in the same process. loadEnvFile alone keeps
// the previous branch's values, so refresh the Neon settings together.
if (import.meta.env?.DEV && existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
  const local = parseEnv(readFileSync('.env.local', 'utf8'));
  for (const key of [
    'NEON_AUTH_BASE_URL', 'STREAMER_AUTH_ISSUER', 'STREAMER_AUTH_AUDIENCE',
    'STREAMER_AUTH_JWKS_URL', 'STREAMER_ACCOUNTS_DATABASE_URL', 'STREAMER_BENEFITS_DATABASE_URL',
    'STREAMER_WEB_AUTH_ISSUER',
    'STREAMER_SPACE_OFFICIAL_YOUTUBE_API_KEY',
    'YOUTUBE_DAILY_QUOTA',
  ]) {
    if (local[key] !== undefined) process.env[key] = local[key];
  }
}
