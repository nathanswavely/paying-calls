import { defineMiddleware, sequence } from 'astro:middleware';
import { toolGuard } from '@swavely-lol/kit/guard';
import { householdOf } from './lib/data';
import { getEnv, u } from './lib/env';

/**
 * Who is this: the Hub says (swavely-lol ADR-0001), through the kit's guard. Then, which
 * Household are they of. The links handed out (`/c/…` to leave a Household a first Card,
 * `/h/…` to join it, `/s/…` into a Society) open signed out, showing only names, since someone holding
 * one may make themselves a Person (swavely-lol ADR-0005). Everything else needs a
 * Person, and everything but founding a Household needs a Household.
 */
const under = (pathname: string, path: string) => pathname === u(path) || pathname.startsWith(u(path) + '/');
const LINKS = ['/c', '/h', '/s'];
const PLAIN = ['/healthz', '/sw.js', '/manifest.webmanifest'];
const isFile = (pathname: string) => PLAIN.includes(pathname.slice(u('/').length - 1)) || /\/_astro\/|\.(png|txt)$/.test(pathname);

const household = defineMiddleware(async (ctx, next) => {
  const { pathname } = ctx.url;
  const viewer = ctx.locals.viewer;
  if (!viewer || isFile(pathname)) return next();
  ctx.locals.household = (await householdOf(getEnv().DB, viewer.id)) ?? undefined;
  // Once, before their first look at the week: what all this is.
  if (ctx.locals.household?.introduced === false && ctx.request.method === 'GET' && pathname.replace(/\/$/, '') === u('/').replace(/\/$/, '')) return ctx.redirect(u('/tour'), 302);
  if (ctx.locals.household || pathname === u('/found') || LINKS.some((l) => under(pathname, l))) return next();
  return ctx.redirect(u('/found'), 302);
});

export const onRequest = sequence(
  toolGuard({ needsPerson: (pathname) => !isFile(pathname) && !LINKS.some((l) => under(pathname, l)) }),
  household,
);
