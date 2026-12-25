CREATE TABLE IF NOT EXISTS qauth_requests (
 access TEXT PRIMARY KEY,
 pair TEXT UNIQUE,
 session TEXT UNIQUE,
 expires INTEGER NOT NULL,
 rev INTEGER NOT NULL DEFAULT 0,
 body TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS qauth_expiry ON qauth_requests(expires);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS qauth_limits (bucket TEXT PRIMARY KEY, until_ms INTEGER NOT NULL, hits INTEGER NOT NULL);
