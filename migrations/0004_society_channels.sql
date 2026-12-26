-- A Discord channel a Society posts its At Homes to (docs/adr/0004). The token lets anyone who
-- holds it post there, so it never leaves the server: no page shows it, no log prints it.
CREATE TABLE society_channels (
  society_id    TEXT PRIMARY KEY REFERENCES societies (id) ON DELETE CASCADE,
  webhook_id    TEXT NOT NULL,
  webhook_token TEXT NOT NULL,
  connected_at  INTEGER NOT NULL
);
