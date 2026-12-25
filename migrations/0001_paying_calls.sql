-- Everything Paying Calls keeps (CONTEXT.md). People are the Hub's, by id: no name or
-- email is stored here. Deleting a Household takes everything of its own with it, by
-- cascade; what must outlive it (a Society) is handed over first, in src/lib/data.ts.
-- Local dates and times are wall-clock in the one zone of src/lib/time.ts.

CREATE TABLE households (
  id           TEXT PRIMARY KEY,             -- 'hh_' + random
  name         TEXT NOT NULL,                -- 'The Swavelys'
  direction    TEXT,                         -- where to find them, in their own words
  default_mode TEXT NOT NULL DEFAULT 'drop-in' CHECK (default_mode IN ('drop-in', 'ask-first')),
  away_until   TEXT,                         -- 'YYYY-MM-DD', the first day they receive again
  card_link    TEXT NOT NULL UNIQUE,         -- lets a stranger leave a first Card
  member_link  TEXT NOT NULL UNIQUE,         -- lets someone join this Household
  founded_at   INTEGER NOT NULL
);

-- One Household per Person, by primary key. acts = 0: a Managed Person, only listed.
CREATE TABLE members (
  person_id    TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  acts         INTEGER NOT NULL DEFAULT 1,
  joined_at    INTEGER NOT NULL
);
CREATE INDEX members_household ON members (household_id);

-- Always both ways round, so one lookup answers either side.
CREATE TABLE acquaintances (
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  other_id     TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  since        INTEGER NOT NULL,
  PRIMARY KEY (household_id, other_id)
);
CREATE INDEX acquaintances_other ON acquaintances (other_id);

-- The organizer does not cascade, on purpose: a Household cannot be deleted while it
-- still organizes, so a Society is never lost by accident.
CREATE TABLE societies (
  id           TEXT PRIMARY KEY,             -- 'so_' + random
  name         TEXT NOT NULL,
  organizer_id TEXT NOT NULL REFERENCES households (id),
  created_at   INTEGER NOT NULL
);
CREATE TABLE society_households (
  society_id   TEXT NOT NULL REFERENCES societies (id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  invited_at   INTEGER NOT NULL,
  accepted_at  INTEGER,                      -- NULL until any member accepts
  PRIMARY KEY (society_id, household_id)
);
CREATE INDEX society_households_household ON society_households (household_id);

CREATE TABLE standing (
  id           TEXT PRIMARY KEY,             -- 'st_' + random
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  weekday      INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),  -- 0 is Sunday
  starts       TEXT NOT NULL,                -- 'HH:MM'
  ends         TEXT NOT NULL,
  mode         TEXT NOT NULL CHECK (mode IN ('drop-in', 'ask-first')),
  society_id   TEXT REFERENCES societies (id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL
);
CREATE INDEX standing_household ON standing (household_id);

-- One dated window. Kept a day past its end, then deleted (docs/adr/0003).
CREATE TABLE at_homes (
  id            TEXT PRIMARY KEY,            -- 'ah_' + random
  household_id  TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  day           TEXT NOT NULL,               -- 'YYYY-MM-DD'
  starts        TEXT NOT NULL,               -- 'HH:MM', the same day
  ends          TEXT NOT NULL,
  starts_at     INTEGER NOT NULL,            -- unix seconds
  ends_at       INTEGER NOT NULL,
  mode          TEXT NOT NULL CHECK (mode IN ('drop-in', 'ask-first')),
  society_id    TEXT REFERENCES societies (id) ON DELETE CASCADE,  -- NULL: everyone acquainted
  standing_id   TEXT REFERENCES standing (id) ON DELETE SET NULL,
  standing_day  TEXT,                        -- the day the habit made it for, though it may since have moved
  called_off_at INTEGER,
  told_start    INTEGER NOT NULL DEFAULT 0,  -- the "At Home now" push has gone
  UNIQUE (standing_id, standing_day)
);
CREATE INDEX at_homes_household ON at_homes (household_id, starts_at);
CREATE INDEX at_homes_ends ON at_homes (ends_at);

-- An intention, never a record of a visit.
CREATE TABLE calls (
  id         TEXT PRIMARY KEY,               -- 'ca_' + random
  at_home_id TEXT NOT NULL REFERENCES at_homes (id) ON DELETE CASCADE,
  person_id  TEXT NOT NULL,
  about      TEXT,                           -- 'HH:MM', roughly when
  state      TEXT NOT NULL CHECK (state IN ('announced', 'asked', 'welcome', 'not-today')),
  dismissed  INTEGER NOT NULL DEFAULT 0,     -- the offer to leave a Card instead was taken or waved off
  made_at    INTEGER NOT NULL,
  UNIQUE (at_home_id, person_id)
);
CREATE INDEX calls_person ON calls (person_id);

CREATE TABLE cards (
  id                TEXT PRIMARY KEY,        -- 'cd_' + random
  household_id      TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,  -- whose Salver
  person_id         TEXT NOT NULL,           -- who left it
  from_household_id TEXT REFERENCES households (id) ON DELETE SET NULL,
  fold              TEXT NOT NULL CHECK (fold IN ('none', 'visit', 'congratulation', 'condolence', 'leave')),
  left_at           INTEGER NOT NULL
);
CREATE INDEX cards_household ON cards (household_id, left_at);
CREATE INDEX cards_person ON cards (person_id);

-- What each Person has chosen to hear about. NULL: the default for that kind.
CREATE TABLE choices (
  person_id   TEXT PRIMARY KEY,
  now         INTEGER,
  planned     INTEGER,
  calls       INTEGER,
  answers     INTEGER,
  cards       INTEGER,
  society     INTEGER,
  weekly      INTEGER,
  weekly_sent TEXT                           -- the Thursday last dealt with
);

CREATE TABLE push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  person_id  TEXT NOT NULL,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX push_subscriptions_person ON push_subscriptions (person_id);
