-- What was found about a company (email empty, shared) and the proposal each student got for it.
CREATE TABLE IF NOT EXISTS xrays (business_id INTEGER NOT NULL, email TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (business_id, email));
