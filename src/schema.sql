CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, is_admin INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, daily_limit INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_codes (id INTEGER PRIMARY KEY, email TEXT NOT NULL, code_hash TEXT NOT NULL, ip TEXT NOT NULL DEFAULT '', sent_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS login_codes_email ON login_codes(email, sent_at);
CREATE INDEX IF NOT EXISTS login_codes_sent ON login_codes(sent_at);
CREATE TABLE IF NOT EXISTS search_attempts (email TEXT NOT NULL, day TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS search_attempts_day ON search_attempts(email, day);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS searches (id INTEGER PRIMARY KEY, query_key TEXT NOT NULL, segment TEXT NOT NULL, region TEXT NOT NULL, place TEXT, created_at INTEGER NOT NULL, month TEXT NOT NULL, cost_usd REAL NOT NULL, status TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS searches_key ON searches(query_key, created_at);
CREATE TABLE IF NOT EXISTS user_searches (id INTEGER PRIMARY KEY, email TEXT NOT NULL, search_id INTEGER, day TEXT NOT NULL, charged INTEGER NOT NULL, created_at INTEGER NOT NULL, own INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS api_keys (email TEXT PRIMARY KEY, serper BLOB NOT NULL, hint TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS user_searches_day ON user_searches(email, day);
CREATE TABLE IF NOT EXISTS businesses (id INTEGER PRIMARY KEY, search_id INTEGER NOT NULL, name TEXT NOT NULL, address TEXT, rating REAL, votes INTEGER, phone TEXT, website TEXT, whatsapp TEXT, instagram TEXT, email TEXT, enrich_status TEXT NOT NULL, extra TEXT, signals TEXT, seo TEXT);
CREATE INDEX IF NOT EXISTS businesses_search ON businesses(search_id);
CREATE TABLE IF NOT EXISTS contacted (email TEXT NOT NULL, business_id INTEGER NOT NULL, PRIMARY KEY (email, business_id));
CREATE TABLE IF NOT EXISTS templates (email TEXT PRIMARY KEY, whatsapp TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS geocodes (region_key TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL, label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wa_auth (email TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL, PRIMARY KEY (email, key));
CREATE TABLE IF NOT EXISTS wa_queue (id INTEGER PRIMARY KEY, email TEXT NOT NULL, business_id INTEGER NOT NULL, name TEXT NOT NULL, number TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, sender TEXT NOT NULL, day TEXT, sent_at INTEGER, kind INTEGER NOT NULL DEFAULT 0, jid TEXT, node TEXT);
CREATE INDEX IF NOT EXISTS wa_queue_email ON wa_queue(email, status);
CREATE INDEX IF NOT EXISTS wa_queue_number ON wa_queue(number);
CREATE TABLE IF NOT EXISTS wa_prefs (email TEXT PRIMARY KEY, paused INTEGER NOT NULL DEFAULT 0, start_hour INTEGER NOT NULL DEFAULT 8, end_hour INTEGER NOT NULL DEFAULT 21, daily_limit INTEGER NOT NULL DEFAULT 20);
CREATE TABLE IF NOT EXISTS wa_flow (email TEXT PRIMARY KEY, follow_on INTEGER NOT NULL, follow_since INTEGER NOT NULL, follow1 TEXT NOT NULL, days1 INTEGER NOT NULL, follow2 TEXT NOT NULL, days2 INTEGER NOT NULL, auto_on INTEGER NOT NULL, auto_reply TEXT NOT NULL, rules TEXT, board TEXT);
-- Where each company is in the script.
CREATE TABLE IF NOT EXISTS wa_script (email TEXT NOT NULL, number TEXT NOT NULL, business_id INTEGER NOT NULL, name TEXT NOT NULL, sender TEXT NOT NULL, at TEXT NOT NULL, seen TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0, waiting INTEGER NOT NULL DEFAULT 0, since INTEGER NOT NULL, PRIMARY KEY (email, number));
CREATE TABLE IF NOT EXISTS wa_replies (id INTEGER PRIMARY KEY, email TEXT NOT NULL, msg_id TEXT NOT NULL, number TEXT NOT NULL, business_id INTEGER NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, opted_out INTEGER NOT NULL, UNIQUE (email, msg_id));
CREATE TABLE IF NOT EXISTS wa_messages (id INTEGER PRIMARY KEY, email TEXT NOT NULL, number TEXT NOT NULL, msg_id TEXT NOT NULL, from_me INTEGER NOT NULL, origin TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, UNIQUE (email, msg_id));
CREATE INDEX IF NOT EXISTS wa_messages_chat ON wa_messages(email, number, at);
CREATE TABLE IF NOT EXISTS wa_contacts (email TEXT NOT NULL, number TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', labels TEXT NOT NULL DEFAULT '[]', seen_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (email, number));
CREATE TABLE IF NOT EXISTS wa_labels (email TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (email, name));
-- The captain's keys, encrypted; what each student sells; and one line per proposal asked, for the monthly limit.
CREATE TABLE IF NOT EXISTS app_keys (name TEXT PRIMARY KEY, value BLOB NOT NULL, hint TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS profiles (email TEXT PRIMARY KEY, offer TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS proposals (id INTEGER PRIMARY KEY, email TEXT NOT NULL, business_id INTEGER NOT NULL, month TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS proposals_month ON proposals(email, month);
-- What was found about a company (email empty, shared) and the proposal each student got for it.
CREATE TABLE IF NOT EXISTS xrays (business_id INTEGER NOT NULL, email TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (business_id, email));
-- Prints of the Google result page: a line for each one taken (they cost), the picture only on the newest.
CREATE TABLE IF NOT EXISTS serp_prints (id INTEGER PRIMARY KEY, search_id INTEGER NOT NULL, email TEXT NOT NULL, month TEXT NOT NULL, cost_usd REAL NOT NULL, keyword TEXT NOT NULL, tops TEXT NOT NULL, image TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS serp_prints_search ON serp_prints(search_id, email);
-- The tall page each print was cut from, one for each search and student, so the cut can be changed later.
CREATE TABLE IF NOT EXISTS serp_full (search_id INTEGER NOT NULL, email TEXT NOT NULL, image TEXT NOT NULL, PRIMARY KEY (search_id, email));
-- Queued messages that go with a print. The number guards against a queue id used again.
CREATE TABLE IF NOT EXISTS wa_media (queue_id INTEGER PRIMARY KEY, number TEXT NOT NULL, search_id INTEGER NOT NULL);
