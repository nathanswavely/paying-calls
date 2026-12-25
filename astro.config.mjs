// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';

// Paying Calls lives at swavely.lol/calls, beside the Hub (swavely-lol ADR-0001). Every
// page is rendered on request: who is signed in, and what they may see, are asked each time.
export default defineConfig({
  site: 'https://swavely.lol',
  base: '/calls',
  trailingSlash: 'ignore',
  output: 'server',
  session: false,
  adapter: cloudflare({
    imageService: 'passthrough',
  }),
});
