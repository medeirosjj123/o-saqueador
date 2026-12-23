-- The captain's keys, encrypted; what each student sells; and one line per proposal asked, for the monthly limit.
CREATE TABLE IF NOT EXISTS app_keys (name TEXT PRIMARY KEY, value BLOB NOT NULL, hint TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS profiles (email TEXT PRIMARY KEY, offer TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS proposals (id INTEGER PRIMARY KEY, email TEXT NOT NULL, business_id INTEGER NOT NULL, month TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS proposals_month ON proposals(email, month);
