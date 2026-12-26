# One Household can always ask first, and is not told

## Status

accepted (2026-12-26)

## Decision

A Household can say of another that it always asks first. To that one, all of its At
Homes read as Ask-first and behave so, whatever everyone else sees. Nothing tells them it
is only for them. Announced Calls stand.

It can also be set on a Society link for one friend, so that it holds from the moment they
join.

## Context

Some people are welcome in a Society but not at the door unannounced. Leaving them out, or
making every At Home Ask-first, were the only ways to say so.

## Considered Options

**Say so plainly.** More honest, and it would sting. Declined.

**Everyone new asks first until told otherwise.** Declined: each friend would have to be
switched over by hand.

## Consequences

- Everything that says Drop in or Ask first must say it for the Household reading: pages,
  notifications and the weekly email. `getAtHome` takes who is looking.
- Discord posts say neither, since one post is read by all (ADR-0004).
- Two friends comparing notes can find out.
