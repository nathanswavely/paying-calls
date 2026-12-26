import type { APIRoute } from 'astro';
import { u } from '../lib/env';

/** What the Home Screen needs. The scope is the whole origin so that signing in, on the Hub, stays inside the app. */
export const GET: APIRoute = () =>
  new Response(
    JSON.stringify({
      name: 'Paying Calls', short_name: 'Calls', id: u('/'), start_url: u('/'), scope: '/', display: 'standalone',
      background_color: '#f1ede3', theme_color: '#f1ede3',
      icons: [
        { src: u('/icon-192.png'), sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: u('/icon-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: u('/icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    }),
    { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } },
  );
