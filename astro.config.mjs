import netlify from '@astrojs/netlify';
import node from '@astrojs/node';
import react from '@astrojs/react';
import { defineConfig, envField } from 'astro/config';
import { siteOrigin } from './src/lib/desktop-origin.ts';
import { webSessionMaxAge } from './src/lib/web-session.ts';

export default defineConfig({
  site: siteOrigin,
  adapter: process.env.NETLIFY === 'true' ? netlify() : node({ mode: 'standalone' }),
  session: {
    cookie: { maxAge: webSessionMaxAge },
    ...(process.env.NETLIFY === 'true' && {
      driver: { entrypoint: new URL('./src/lib/netlify-session-driver.mjs', import.meta.url) },
    }),
  },
  integrations: [react()],
  vite: {
    ssr: { noExternal: [/^@usewaypoint\//] },
  },
  env: {
    schema: {
      WEBHOOK_DISCORD: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
