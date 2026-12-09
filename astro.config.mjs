import netlify from '@astrojs/netlify';
import node from '@astrojs/node';
import react from '@astrojs/react';
import { defineConfig, envField } from 'astro/config';

export default defineConfig({
  site: 'https://streamerspace.com.br',
  adapter: process.env.NETLIFY === 'true' ? netlify() : node({ mode: 'standalone' }),
  integrations: [react()],
  env: {
    schema: {
      WEBHOOK_DISCORD: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
