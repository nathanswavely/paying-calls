import server from '@astrojs/cloudflare/entrypoints/server';
import { runRemovals } from '@swavely-lol/kit/removals';
import { forget, makeStanding, purgePerson } from './lib/data';
import { sendWeekly, tellBeginning } from './lib/notices';

/**
 * Paying Calls' Worker: the Astro app for every request under swavely.lol/calls, and a
 * cron every five minutes (wrangler.jsonc). Each part is safe to run twice, and one
 * failing does not stop the rest:
 *
 * 1. forget whoever the Hub has Removed (swavely-lol ADR-0003; the Hub cannot call a
 *    Tool, so the Tool asks it),
 * 2. forget At Homes and their Calls a day after they end, and old Cards,
 * 3. make the At Homes that habits are owed, four weeks ahead,
 * 4. tell friends of an At Home that is beginning, and
 * 5. on Thursday mornings, send who is at home this week.
 */
export default {
  fetch: server.fetch,
  async scheduled(_controller: ScheduledController, env: ToolEnv) {
    const jobs: [string, () => Promise<unknown>][] = [
      ['removed', async () => (await runRemovals(env, purgePerson)).removed],
      ['forgotten', () => forget(env.DB)],
      ['made', () => makeStanding(env.DB)],
      ['beginning', () => tellBeginning(env)],
      ['weekly', () => sendWeekly(env)],
    ];
    const done: string[] = [];
    let failed: unknown;
    for (const [name, run] of jobs) {
      try { done.push(`${name} ${await run()}`); } catch (e) { failed = e; console.error(`cron ${name}`, e); }
    }
    console.log(`cron: ${done.join(', ')}`);
    if (failed) throw failed;
  },
};
