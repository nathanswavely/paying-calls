-- Links into a Society (docs/adr/0005). 'one' admits one Household and is then gone, 'group'
-- admits anyone until it expires, 'ask' only lets them ask the organizer.
CREATE TABLE society_links (
  token      TEXT PRIMARY KEY,
  society_id TEXT NOT NULL REFERENCES societies (id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('one', 'group', 'ask')),
  asks_first INTEGER NOT NULL DEFAULT 0,   -- 'one' only: they always ask the organizer's Household first
  made_at    INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX society_links_society ON society_links (society_id);

-- Households that asked to join by an 'ask' link. One turned down stays a while, marked, so
-- that asking again tells nobody.
CREATE TABLE society_asks (
  society_id   TEXT NOT NULL REFERENCES societies (id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  asked_at     INTEGER NOT NULL,
  declined     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (society_id, household_id)
);

-- other_id always asks household_id first, even when it is at home to drop-ins (docs/adr/0006).
CREATE TABLE asks_first (
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  other_id     TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  PRIMARY KEY (household_id, other_id)
);
