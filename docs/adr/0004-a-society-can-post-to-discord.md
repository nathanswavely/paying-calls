# A Society can post to a Discord channel, one way

## Status

accepted (2026-12-26)

## Decision

A Society's organizer can connect one Discord channel by pasting its webhook URL. From
then on the channel hears when a Household sets, changes or calls off an At Home kept to
that Society. It is off until connected, and either way nothing comes back from Discord.

- **Only At Homes kept to that Society.** One open to every friend is never posted, even
  if it used to be the Society's.
- **Never an address, a caller, or how long someone is away.** A post has the Household's
  name, the hours, drop-in or ask-first, and a link that opens only for those who may see it.
- **Everyone in it is told.** The channel may hold people outside the Society, so the other
  Households are emailed when it is connected, and the Society's page, its invitation and
  the form where hours are set all say so.
- **The webhook URL is a secret.** Whoever has it can post there. It is stored in the
  database, checked to be Discord's, and never shown on a page or written to a log.

## Context

Some groups already talk on Discord, and hours are only useful if they are seen.

## Considered Options

**A bot**, so people could set hours or say they mean to come from Discord. Declined for
now: each person would have to link a Discord account, and it is a service to run.

**Each Household choosing for itself.** Declined for now: keeping an At Home to the Society
is already a choice made each time, and the form says where it goes.

## Consequences

- What was posted stays in Discord. Paying Calls forgets what is over (ADR-0003); the
  channel does not.
- Hours set before a channel is connected are not posted when it is.
- If the webhook is deleted in Discord, the connection is dropped and the organizer told.
- If the Society changes hands, the channel stays connected and its new organizer can
  disconnect it.
