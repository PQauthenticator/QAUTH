CREATE TABLE qauth_cloud (
 account TEXT PRIMARY KEY,
 generation TEXT NOT NULL,
 revision INTEGER NOT NULL,
 packet TEXT NOT NULL,
 updated INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE qauth_challenge (
 nonce TEXT PRIMARY KEY,
 account TEXT NOT NULL,
 expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX qauth_challenge_expiry ON qauth_challenge(expires);
