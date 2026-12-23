-- Prints of the Google result page: a line for each one taken (they cost), the picture only on the newest.
CREATE TABLE IF NOT EXISTS serp_prints (id INTEGER PRIMARY KEY, search_id INTEGER NOT NULL, email TEXT NOT NULL, month TEXT NOT NULL, cost_usd REAL NOT NULL, keyword TEXT NOT NULL, tops TEXT NOT NULL, image TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS serp_prints_search ON serp_prints(search_id, email);
-- The tall page each print was cut from, one for each search and student, so the cut can be changed later.
CREATE TABLE IF NOT EXISTS serp_full (search_id INTEGER NOT NULL, email TEXT NOT NULL, image TEXT NOT NULL, PRIMARY KEY (search_id, email));
-- Queued messages that go with a print. The number guards against a queue id used again.
CREATE TABLE IF NOT EXISTS wa_media (queue_id INTEGER PRIMARY KEY, number TEXT NOT NULL, search_id INTEGER NOT NULL);
