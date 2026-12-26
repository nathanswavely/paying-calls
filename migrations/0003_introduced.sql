-- When this Person first went through the introduction (src/pages/tour.astro). Kept here and
-- not in the browser, since the Home Screen app does not share Safari's storage.
ALTER TABLE members ADD COLUMN introduced_at INTEGER;
