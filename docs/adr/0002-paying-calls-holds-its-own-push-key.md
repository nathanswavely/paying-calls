# Paying Calls holds one secret, its own push key

## Status

accepted (2026-12-25). A narrow exception to swavely-lol ADR-0001, under which a Tool
holds no secrets because the Hub signs people in and sends the mail.

## Decision

Paying Calls sends web push itself. It keeps each device's subscription in its own
database and holds the private half of one VAPID key pair as a Worker secret
(`VAPID_PRIVATE_KEY`); the public half is an ordinary variable in `wrangler.jsonc`.
Email still goes through the Hub, and no address is held here.

Without the key nothing breaks: what would have been a notification goes by email where
the kind allows it.

## Context

"We are at home now" is no use an hour late, and email is often an hour late. The kit and
the Hub have no push today, and this is the only Tool that needs it.

## Considered Options

**The Hub sends push for every Tool.** Keeps Tools free of secrets, and a Person would
allow notifications once. Declined for now: it changes the Hub for one Tool. A browser
ties a subscription to the service worker that made it, so moving later means asking each
person again.

**A push library.** Those in common use expect Node's crypto. The two standards involved
(RFC 8291, RFC 8292) are one short file here, checked against the RFC's own example.

## Consequences

- Losing or changing the key silences every device until each turns notifications on again.
- A subscription the push service reports gone is deleted.
