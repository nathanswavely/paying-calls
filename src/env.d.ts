/// <reference types="astro/client" />

/** Environment the Worker runs with: wrangler.jsonc bindings and vars, secrets, and .dev.vars locally. */
interface ToolEnv {
  /** The Hub's HubApi entrypoint, over a service binding. */
  HUB: import('@swavely-lol/kit/contract').HubApiContract;
  /** Households and everything of theirs. */
  DB: D1Database;
  /** The push key pair (docs/adr/0002). Either missing: no push, email instead. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** Tests only: one more origin a push subscription may name. Never set in production. */
  PUSH_TEST_ORIGIN?: string;
  /** Tests only: where Discord is. Never set in production. */
  DISCORD_TEST_ORIGIN?: string;
  /** Development only: milliseconds to add to every database call (the kit's dev-latency). */
  DEV_DB_LATENCY_MS?: string;
  /** Development only: where the Hub runs (http://localhost:4331). Production: same origin. */
  HUB_ORIGIN?: string;
}

declare namespace App {
  interface Locals {
    /** The signed-in Person, if any (the kit's toolGuard). Only the two links and founding go without a Household. */
    viewer?: import('@swavely-lol/kit/contract').Viewer;
    /** Their Household, if they have one (src/middleware.ts). */
    household?: import('./lib/data').Household & { introduced: boolean };
  }
}
