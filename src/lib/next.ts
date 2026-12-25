import { u } from './env';
/** Where to go next, if it is somewhere in this Tool; its front page otherwise. */
export function safeNext(v: string | null): string {
  if (!v || /[\\\s]/.test(v)) return u('/');
  const url = new URL(v, 'https://x.invalid');
  const inside = url.origin === 'https://x.invalid' && (url.pathname === u('/').replace(/\/$/, '') || url.pathname.startsWith(u('/').replace(/\/?$/, '/')));
  return inside ? url.pathname + url.search : u('/');
}
