# QAUTH 0.6.1 · PWA test release

Use synthetic accounts only. This build has no independent security audit. It demonstrates a local encrypted authenticator, a password manager, and a sample sign-in approval service. The sample service allows public device registration for a demo account. Production integrations must separately authenticate enrollment, bind account and session state, and revoke lost devices.

## Security Assessment

[QAUTH Security Assessment Report v0.6.1 (PDF)](docs/security/QAUTH-Security-Assessment-Report-v0.6.1.pdf) | SAR-04 | 26 December 2026

This internal engineering review covers vault protection, sign-in approvals, recovery drills and hybrid TLS tests. It documents the remaining release conditions. QAUTH has not undergone an independent security audit. Use test accounts only.

## Quick start

**Favorites & categories:** In Codes and Passwords, tap the star to pin an entry above the others. Use Favorites or the category filter to narrow the list; create, change or remove an entry's category in its editor. Categories are reusable names shared between both vault views. The metadata is encrypted with each entry and included in encrypted backups, device transfers and optional cloud sync. Entries from older versions and external imports remain uncategorized until organized. Older clients may discard this new metadata when restoring/syncing; update all clients before using it across devices. No new server data fields are needed.

Use Node.js 24.7 or later. Run the following commands from the root of this repository.

```sh
npm ci
npm run build
npm test
npm start
```

Open [the local app](http://127.0.0.1:4173/) and choose **Try demo accounts**. The local server uses an in-memory database unless you set `QAUTH_DB`. A phone installation requires a trusted HTTPS origin.

This repository contains the web app, SDK, server, Worker and database migrations. The native platform projects are outside this PWA release. For local Web Push tests, run `node vapid.mjs` once, set `VAPID_SUBJECT` in the generated `.env` to your contact URL, then start the server with `node --env-file=.env start.mjs`. Keep secrets and vault exports out of version control.

## Install and unlock

Install the HTTPS app on your home screen before creating a vault. Some browsers give installed apps separate storage. Create a vault, save and confirm all eight groups of the recovery key, then create and verify the same PRF-capable passkey. Device verification may use a PIN or biometrics. The provider may sync the credential. The app does not enforce hardware binding.

The browser stores a local AES-256-GCM vault under the existing storage name. Its random key has two independent encrypted copies. One uses a WebAuthn PRF result after required user verification, the other a separate 256-bit random recovery secret. Only the previous record format supports password verification for migration. The new record replaces the old one after setup, both unlock paths and a check for intervening changes succeed. Earlier exports or copies remain accessible with their original credentials.

## Address and recovery

Start new installations at **https://qauth.tech/**. The www address preserves existing storage, upgrade, unlock, cloud recovery and encrypted export. It guides new setups to the primary address. Storage and recovery identity depend on the origin. For an older installation, download a fresh file and keep the matching key separately. Restore into an empty profile on the primary address, check entries and codes, then save a new backup and choose whether to enable sync. Retain the old installation until verification. Existing cloud backups stay on their original account until explicitly deleted.

## Optional QAUTH cloud account

Create local vault saves codes and passwords on this device only. Setup, edits and manual backups require no QAUTH account. Existing synced accounts keep their previous choice. New vaults stay local until Settings → Enable cloud sync, which requires passkey verification and the existing local recovery key. Restore cloud account uses the original account recovery key on a blank profile at the same HTTPS origin. Protect this key like the whole account. A person who obtains it can read, change or delete the backup. There is no email reset.

New accounts encrypt snapshots with AES-256-GCM and bind the origin, account, generation and revision. Each device has separate ML-DSA-65 signing and ML-KEM-768 recipient keys. An independently derived recovery authority signs the device roster. Updating membership replaces the snapshot key and creates a new encrypted key envelope for every remaining device and recovery. The server verifies single-use signed operations using 60-second challenges and commits policy, encrypted data and revision together. It sees public membership metadata, including enrollment times. Local unlock uses WebAuthn PRF.

The server stores the latest encrypted snapshot and sees metadata including the account identifier, sizes, access times and revision. It does not receive plaintext entries, recovery material or private keys. Protecting against compromised client code, a malicious hosting provider serving altered JavaScript, rollback on a fresh client, or denial of service requires additional safeguards. No production availability guarantee applies.

Wait for Synced before switching devices. While unlocked, changes upload automatically. Reopening, returning online, revisiting the app or a 45-second timer triggers reconciliation. Local edits are retained offline. The preview accepts about 510 KiB per serialized snapshot. Concurrent edits pause sync for a choice between copies. Save a separate backup first. A generation identifier prevents stale writes after deletion and re-creation. Deletion removes the active hosted record, leaving local copies and possible provider retention. Disconnect only changes the current device.

In Settings, choose **Manage cloud account**. Match device IDs, remove a lost device or rotate the encryption key. Management requires the original account recovery key and a passkey check. A removed device keeps old local data. Change passwords and regenerate TOTP secrets at the issuing services if those copies may be exposed. Anyone with the original recovery key can enroll again. If this key is compromised, migrate to a fresh vault and new account. Disconnect affects local state only. Remove abandoned device registrations separately.

Existing 0.5 accounts keep shared access until the user selects **Upgrade device protection**. Sync and export each copy first. The upgrade retains the current snapshot and authorizes only the upgrading installation. On remaining installations use **Rejoin upgraded account** after checking local backups. This replaces local entries. Existing app builds should be closed and updated. Protected records require the new server, so do not roll the API back to a legacy build after enabling them. Up to ten devices can be linked. At capacity, recovery offers an explicit option to replace all device links.

For integrating applications, use the authenticated account service in sdk/README.md. The public demo does not authenticate real accounts.

## Security Center

Open Settings → Security Center to inspect the unlocked vault configuration, device approval key presence, backup status and password review. Key presence does not verify a remote integration. The local checks count exact password reuse, lengths under 15 Unicode code points and simple patterns. They do not query a breach service or certify password strength. Change passwords at the service before editing the saved copies.

A local export request records only the existing vault ID and encrypted revision IV in browser storage. Earlier downloads are unknown. Saving the vault again, including a sync update, changes the revision. A requested download does not confirm file retention or successful recovery. Cloud sync remains optional.

These checks were added after the v0.6.1 assessment.

## Import from Google Authenticator

In Codes → Add account, choose **Import from Google Authenticator**. On the source device select Transfer accounts → Export accounts, choose test accounts and scan each QR in QAUTH. The regular QR scanner also recognizes these transfers. A local image can be selected instead. QR images contain account secrets. Never share them or save them to a synced photo library.

QAUTH reads offline v1 transfer QR codes locally, in any order within one export. Check the preview before confirming. Duplicate keys and unsupported entries are skipped. Only 30-second TOTP entries with supported keys, SHA-1/256/512 and 6 or 8 digits are supported. HOTP is excluded. Compare codes before removing originals. Save a fresh encrypted backup. If cloud sync is enabled, the imported accounts join the encrypted sync.

This feature was added after the published v0.6.1 assessment. Test with synthetic accounts only.

## Recovery and migration

- After any change, use Settings → Download backup. Store the encrypted .qauth file separately from the recovery key. Downloads are snapshots. Local-only vaults require manual backups.
- With local data intact, choose Use recovery key to reset access. On an empty installation, Restore backup requires both the file and its matching key. Finish the setup with new credentials, then download a new backup. Previous backups retain their old keys.
- On an older vault, verify the previous password or registered passkey. If that device cannot create a PRF passkey, confirm your migration recovery key, select Save for another device and download the encrypted snapshot. Restore it on a compatible device before removing anything from the old one.
- To copy entries directly, select Receive a vault on an empty device. On the source, choose Settings → Transfer to device, scan the receiving QR and compare both displays in person. Approve with a fresh passkey check. Never share the code with someone else. Local-only copies are independent. Transfers default to local copies even when the source syncs. Selecting Link this device to cloud sync requires the original account recovery key and grants revocable sync access. Remove incomplete links if delivery fails.
- Upgrade, restore and copy create a fresh device identity. Re-enroll with any relying services as needed. Backups of an existing vault contain its encrypted body including the device identity. File restore reads entries into an independent local vault.

## Security scope

The transfer uses an expiring three-minute invite with a secret exchanged by QR or manual code, HKDF-separated capabilities, a MAC over the recipient offer, ML-KEM-768, AES-GCM and an ML-DSA-65 signature over the bound copy. The server relays ciphertext, consumes it once, rejects expired reads and deletes stale rows on subsequent invite creation. Pairing relies on the private invite and user comparison. The sender verification key travels inside the encrypted package and is not a pre-registered identity on the recipient. A protected cloud transfer includes a new sync credential in the encrypted payload. The source creates that credential and must be trusted during enrollment. No owner credential is transferred.

Post-quantum algorithms apply to QAUTH account request signatures, approvals and the transfer protocol. WebAuthn providers, browser storage, TLS and third-party TOTP services have independent security properties. Malicious app updates, script injection, device compromise and loss of both recovery materials are outside the protection offered by this preview.

## Development

Use Node.js 24.7 or later and a local Chrome installation. Run `npm ci`, `npm run build`, `npm test` and `npm run test:ui`. With LIVE unset, set ALIAS_ONLY=1 for the isolated www migration test. Set CLOUD_ONLY=1 for the cloud enrollment, recovery, sync, conflict and deletion suite. The UI tests use isolated browser contexts with virtual CTAP2 credentials. The standalone HTML supports demo mode only. Use HTTPS or localhost for real passkeys. The hosted worker uses the DB binding and the migrations in drizzle. Never supply production credentials to browser tests.

## Cloudflare deployment

See [release checks and retention](OPERATIONS.md) for the five-minute Cron Trigger, HTTPS policy, data handling, mobile verification and rollback.

Run `npm run build:cloudflare` after installing dependencies in a clean checkout. This builds the standard app and creates a separate deployment in `.wrangler/qauth/`. Run `npm test` before publishing.

- Use `api.mjs` as the Worker entry point. Serve only the `assets/` subdirectory as static files. It includes security headers and rewrites for `/` and `/demo`.
- Route `/api/*` to the Worker first. Set both HTML handling and not-found handling to `none`. The deployment uses compatibility date `2026-12-01`.
- Bind a D1 database as `DB` and apply the migrations in `drizzle/` in order. Configure push secrets separately. Keep credentials, database identifiers and vault data out of Git.
- The API expects HTTPS on `qauth.tech` or `www.qauth.tech`. For another deployment, update the host list in `api-worker.js` and the corresponding tests. The public push-key endpoint also accepts preview hosts.
