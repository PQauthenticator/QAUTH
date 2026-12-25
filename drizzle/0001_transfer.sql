CREATE TABLE qauth_transfer (
 id TEXT PRIMARY KEY,
 expires INTEGER NOT NULL,
 writer TEXT NOT NULL,
 reader TEXT NOT NULL,
 offer TEXT NOT NULL,
 packet TEXT
);
--> statement-breakpoint
CREATE INDEX qauth_transfer_expiry ON qauth_transfer(expires);
