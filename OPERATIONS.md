# QAUTH release and retention controls

## HTTPS

Use https://qauth.tech for new installations. The www host remains an independent origin. Both require HTTP to HTTPS redirects and Strict-Transport-Security on static assets and API responses. Stage a short max-age, verify both hosts, then increase to 30 days. The policy excludes other subdomains and preload. Keep TLS available during recovery. To unwind a policy, serve max-age=0 over valid HTTPS and maintain HTTPS throughout the previous lifetime.

## Retention

| Data | Active period | Removal |
| --- | --- | --- |
| Demo pairing and optional push subscription | 120 seconds for pairing | Starting drops the subscription from the request. Cancel or consume removes the row. |
| Approval | 90 seconds | Consumption, cancellation or expiry |
| Device transfer | Three-minute invitation with up to 15 seconds of server admission tolerance | One-time retrieval, cancellation or expiry |
| Cloud challenge | 60 seconds | One use or expiry |
| Rate counters | 60 seconds | Bucket reset or expiry |
| Latest encrypted cloud snapshot and device metadata | Until an authorized replacement or deletion | Signed removal deletes the active row. Disconnect only changes the local installation. |
| Local vault and downloaded files | User controlled | Server operations cannot erase local copies. |

Expired records cease authorizing actions at their deadlines. Configure the Worker Cron Trigger for `*/5 * * * *` in UTC every five minutes. No public cleanup endpoint is needed. The scheduled job deletes up to 2,500 expired rows per temporary table per invocation. A backlog, missed trigger or outage can delay physical cleanup. Review trigger events after deployment and investigate failures. The Node demo runs cleanup at startup and every five minutes. SDK hosts can schedule service.purgeExpired() every five minutes for the separate approval database.

Do not log request payloads, credentials, push endpoints, keys or decrypted records. Runtime checks flag console calls in sensitive modules. Cleanup failures emit a fixed message. Keep provider request-body logging disabled. Restrict dashboard and D1 access, use individual administrator accounts with MFA, review membership before releases and after staff changes, and rotate VAPID secrets if exposed. Re-enroll subscriptions after changing their public key.

Cloudflare [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) documents a seven-day recovery window for Workers Free and 30 days for Workers Paid. Budget for the longer window until the active plan is verified. An active-row deletion does not imply immediate physical erasure of provider backups. No user-specific recovery promise applies to a deleted snapshot.

## Release procedure

1. Review a pull request and the exact source revision. Require a second reviewer for changes to cryptography, identity, deployment or storage. Restrict branch changes and keep provider credentials outside CI.
2. Run npm run guard, npm ci --ignore-scripts, npm audit --package-lock-only --ignore-scripts --audit-level=high, npm run build:cloudflare and npm test. Run the four browser modes with synthetic data, LIVE unset and BUNDLED=1. Run npm run verify:release and preserve the manifest with the deployed version. CI stores the manifest for 30 days. No release job has provider secrets or publish permissions.
3. Verify the linked D1 database, VAPID binding names, API routing, asset policy and current deployment before promoting. Never replace unrelated schedules. Compare public files, check headers and confirm the five-minute schedule after publishing. Keep staging and production databases separate.
4. Roll back only the Worker and matching static assets to a verified compatible build. For 0.6.1, the compatible previous release is 0.6.0. Its API understands protected device rosters. Rollback to 0.5 is unsafe. If rolling back to 0.6.0, remove only this cleanup schedule and promptly restore HSTS and scheduled retention. Keep certificate service, database and VAPID bindings intact. Never restore D1 as part of a code rollback.
5. For a data incident, isolate writes and preserve the current recovery point. Test recovery in isolation and reconcile subsequent deletions, revocations and rotations before serving restored data. If the latest removal state cannot be proven, keep affected snapshots unavailable. Obtain separate approval before a live restore. The automated drill uses a synthetic SQLite copy taken after deletion. It does not perform a production D1 restore.

## Mobile verification

Physical testing was reported complete by the project owner on 25 December 2026. No model, OS, provider or individual outcome was supplied. This is owner-reported coverage. Record device model, OS, browser, passkey provider, build and outcome privately on future releases. Recheck home-screen installation, PRF success and cancellation, relaunch, background lock, offline access, update, push tap, backup recovery and device removal after relevant changes. The four desktop Chrome scenarios provide separate regression evidence.
