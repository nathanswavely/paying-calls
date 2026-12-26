# Paying Calls

A small app at `swavely.lol/calls` for short, unplanned visits between friends: a
Household says when it is at home, friends say they mean to call, and anyone may leave a
Card. It is not for planning parties.

A Tool of the [swavely.lol hub](https://github.com/nathanswavely/swavely-lol), which
signs people in and sends the email. Start with [CONTEXT.md](CONTEXT.md) for the words.

## What it does

- **Households** say when they are at home, not single people. Everyone in one who signs
  in has an equal say.
- **At Homes** are on a day, right now, or most weeks (set out four weeks ahead). Each is
  drop-in or ask-first, and can be kept to one Society. "Not at home until" pauses them.
- **Calls** are an intention, not a booking. A request nobody answers is a no.
- **Cards** lie on a Household's Salver for thirty days, with one of five Folds: thinking
  of you, called and missed you, joy, sympathy, away for a while.
- **Acquaintance** starts with a link. A friend leaves a first Card, you return it, and
  each Household sees the other's At Homes and where to find them.
- **Societies** are groups that all receive one another; each Household accepts once.
  The organizer asks friends by name, or makes a link: for one friend, for a group chat, or
  one that only lets people ask. Links last seven days
  ([ADR-0005](docs/adr/0005-a-society-can-be-joined-by-link.md)).
- **Always asks first** can be set for any one Household, quietly
  ([ADR-0006](docs/adr/0006-one-household-can-always-ask-first.md)).
- **A Discord channel** can be connected to a Society by its organizer, with a webhook.
  Hours kept to that Society are posted there, never an address
  ([ADR-0004](docs/adr/0004-a-society-can-post-to-discord.md)).
- **Notifications** go to phones that turn them on, and by email otherwise.
- **An introduction**, four cards, the first time each person opens it.
- **Nothing is kept.** An At Home and its Calls are forgotten a day after it ends
  ([ADR-0003](docs/adr/0003-what-is-over-is-forgotten.md)).
- **Removal reaches here.** Someone removed from swavely.lol is forgotten within minutes.

It has its own look ([ADR-0001](docs/adr/0001-paying-calls-has-its-own-look.md)), all in
[src/styles/global.css](src/styles/global.css).

All times are read in one zone, `America/New_York` (`ZONE` in
[src/lib/time.ts](src/lib/time.ts)).

## Running it

Start the [Hub](https://github.com/nathanswavely/swavely-lol) first (port 4331), then:

```
cp .dev.vars.example .dev.vars
npm install
npm run db:migrate:local && npm run db:seed:local
npm run dev                      # http://localhost:4335/calls
```

The seed is the Hub's made-up family. `npm run vapid` prints a key pair for `.dev.vars`
if you want to try notifications. Locally the cron runs when you open
`http://localhost:4335/cdn-cgi/handler/scheduled`.

The `overrides` in `package.json` hold the Cloudflare plugin at the Hub's version. Two
local Workers find each other only when those match; if the page says the Worker
`swavely-lol` was not found, that is why, or the Hub is not running.

## Checking it

```
npm run check                             # types, the rules, and the look
HUB_DIR=../swavely-lol npm run test:flow  # the whole thing, end to end
```

`test:flow` runs the Hub and this Tool on their own ports with their own state, so your
dev servers are untouched, and goes through links, Cards, Calls, Societies,
notifications and removal as several made-up people.

## Deploying

After the Hub, run `npm run deploy`. It also applies the migrations and sets the cron.

There is one secret, `VAPID_PRIVATE_KEY`, for notifications
([ADR-0002](docs/adr/0002-paying-calls-holds-its-own-push-key.md)). It lives only in
Cloudflare. A new pair, from `npm run vapid`, would silence every phone until each turns
notifications on again.
