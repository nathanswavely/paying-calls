import type { Household } from './data';
import { actingMembers, clean } from './data';
import { hubUrl } from './env';

/**
 * Someone signed out, holding a Household's link, makes themselves a Person (swavely-lol
 * ADR-0005): credited to that Household's first member, then off to the Hub for a code
 * and back to the link. A known address is simply signed in; nothing here says which.
 */
export async function join(env: ToolEnv, household: Household, next: string, form: FormData): Promise<{ to: string } | { error: string }> {
  const name = clean(form.get('name'), 60);
  const email = clean(form.get('email'), 200).toLowerCase();
  if (!name) return { error: 'Give your name, as it should read on your Card.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'That email address does not look right.' };
  const [addedBy] = await actingMembers(env.DB, [household.id]);
  if (!addedBy) return { error: 'That link no longer works.' };
  await env.HUB.addPerson({ name, email, addedBy, via: `${household.name} on Paying Calls` });
  return { to: hubUrl(env, `/login?${new URLSearchParams({ next, email })}`) };
}
