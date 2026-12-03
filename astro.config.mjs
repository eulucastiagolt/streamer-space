import netlify from '@astrojs/netlify';
import node from '@astrojs/node';
import { defineConfig, envField } from 'astro/config';

export default defineConfig({
  adapter: process.env.NETLIFY === 'true' ? netlify() : node({ mode: 'standalone' }),
  env: {
    schema: {
      WEBHOOK_DISCORD: envField.string({ context: 'server', access: 'secret', optional: true }),
    },
  },
});
