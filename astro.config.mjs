import netlify from '@astrojs/netlify';
import node from '@astrojs/node';
import react from '@astrojs/react';
import { defineConfig, envField } from 'astro/config';
import { siteOrigin } from './src/lib/desktop-origin.ts';

export default defineConfig({
  site: siteOrigin,
  adapter: process.env.NETLIFY === 'true' ? netlify() : node({ mode: 'standalone' }),
  integrations: [react()],
  env: {
    schema: {
      WEBHOOK_DISCORD: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
