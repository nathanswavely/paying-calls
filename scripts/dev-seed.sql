-- Made-up Households for local development (`npm run db:seed:local`), using the Hub's own
-- seed for the People (swavely-lol scripts/dev-seed.sql). Never real people. Homer is
-- acquainted with Abe, shares a Society with Patty and Selma, and has Lisa's first Card
-- waiting. Sign in on the Hub as homer@example.com.
DELETE FROM push_subscriptions; DELETE FROM choices; DELETE FROM cards; DELETE FROM calls; DELETE FROM at_homes; DELETE FROM standing;
DELETE FROM society_households; DELETE FROM societies; DELETE FROM acquaintances; DELETE FROM members; DELETE FROM households;
INSERT INTO households (id, name, direction, default_mode, card_link, member_link, founded_at) VALUES
  ('hh_simpsons', 'The Simpsons', '742 Evergreen Terrace, side door. Park on the street.', 'drop-in', 'seed-card-simpsons-01', 'seed-member-simpsons-01', 0),
  ('hh_abe',      'Abe Simpson',  'Springfield Retirement Castle. Ask at the desk.',       'drop-in', 'seed-card-abe-00000001', 'seed-member-abe-00000001', 0),
  ('hh_bouviers', 'The Bouviers', 'Apartment 1599, Spinster City.',                        'ask-first', 'seed-card-bouviers-01', 'seed-member-bouviers-01', 0),
  ('hh_lisa',     'Lisa Simpson', NULL,                                                    'drop-in', 'seed-card-lisa-0000001', 'seed-member-lisa-0000001', 0);
INSERT INTO members (person_id, household_id, acts, joined_at) VALUES
  ('p_homer', 'hh_simpsons', 1, 0), ('p_marge', 'hh_simpsons', 1, 1), ('p_bart', 'hh_simpsons', 0, 2),
  ('p_abe', 'hh_abe', 1, 0), ('p_patty', 'hh_bouviers', 1, 0), ('p_selma', 'hh_bouviers', 1, 1), ('p_lisa', 'hh_lisa', 1, 0);
INSERT INTO acquaintances (household_id, other_id, since) VALUES ('hh_simpsons', 'hh_abe', 0), ('hh_abe', 'hh_simpsons', 0);
INSERT INTO societies (id, name, organizer_id, created_at) VALUES ('so_springfield', 'Springfield society', 'hh_bouviers', 0);
INSERT INTO society_households (society_id, household_id, invited_at, accepted_at) VALUES ('so_springfield', 'hh_bouviers', 0, 0), ('so_springfield', 'hh_simpsons', 0, 1);
-- Habits, so whatever day this is the next four weeks fill in when the cron runs.
INSERT INTO standing (id, household_id, weekday, starts, ends, mode, society_id, created_at) VALUES
  ('st_simpsons', 'hh_simpsons', 6, '14:00', '16:00', 'drop-in', NULL, 0),
  ('st_abe',      'hh_abe',      0, '10:00', '11:30', 'drop-in', NULL, 0),
  ('st_bouviers', 'hh_bouviers', 3, '19:00', '21:00', 'ask-first', 'so_springfield', 0);
INSERT INTO cards (id, household_id, person_id, from_household_id, fold, left_at) VALUES
  ('cd_1', 'hh_simpsons', 'p_abe',   'hh_abe',      'visit',          unixepoch() - 90000),
  ('cd_2', 'hh_simpsons', 'p_patty', 'hh_bouviers', 'congratulation', unixepoch() - 200000),
  ('cd_3', 'hh_simpsons', 'p_lisa',  'hh_lisa',     'none',           unixepoch() - 3600);
-- Marge has yet to see the introduction; the rest have.
UPDATE members SET introduced_at = 0 WHERE person_id <> 'p_marge';
