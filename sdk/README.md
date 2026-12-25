# @qauth/sdk 0.2.0

## Account service for a relying application

Use the server-only service with Node 24.7+ and a dedicated SQLite database. All service processes must share the same transactional database on one host. Separate databases or eventually consistent replicas are unsupported. Use an authenticated TLS channel for enrollment and approval delivery. This SDK supplies the device factor. The host supplies primary authentication, fresh verification, CSRF checks and session creation.

```js
import { DatabaseSync } from 'node:sqlite'
import { createAccountService } from '@qauth/sdk/service'

const db = new DatabaseSync('qauth-accounts.sqlite')
db.exec('PRAGMA busy_timeout=3000')
const service = createAccountService({
  origin: 'https://login.example.com',
  db,
  async authorize(request, action) {
    // Implement with the host's trusted server-side session and CSRF services.
    const session = await sessions.requirePrimaryAuthentication(request, action)
    await csrf.verify(request, session)
    return {
      authenticated: true,
      csrfVerified: true,
      account: session.accountId,
      sessionId: session.opaqueId,
      verifiedAt: session.lastPrimaryVerificationMs
    }
  }
})
```

Never return client-provided identity fields as the principal. Keep the opaque session identifier server-side, at least 32 characters and generated with a secure RNG. Authorization must reject stale, revoked or insufficient sessions. The adapter additionally checks freshness within five minutes. Require full reauthentication for device changes and allow only pre-authorized primary sessions for second-factor challenges. Apply rate limits at the host.

1. Call **beginEnrollment(request, publicKeys)** after reauthentication. Send the returned binding and envelope over the protected enrollment channel. On the device, check the configured origin and expected account, call openRequest with the binding and compare the code. Require explicit enrollment confirmation and fresh user verification. Use signEnrollment(challenge, identity) from @qauth/sdk/enrollment. Send this proof to **confirmEnrollment(request, proof)** in the same session. Persist the confirmed binding on the device.
2. Call **beginLogin(request, device)** after primary verification. The device opens the envelope with its stored binding. Show the service, account and number. Obtain a fresh local verification before signDecision. The host calls **finish(reply)** on a protected endpoint. Its receipt never grants a session.
3. Grant access only on **consume(request, id)** returning approved for the intended account and original session. Rotate the host session after success. Pending results can be polled again. Final decisions are consumed once. Treat any exception as a failed operation.
4. Use **list(request)** to show bindings and **revoke(request, device)** to remove one and invalidate its outstanding requests. Separately end any already issued host sessions for that device. Manage cloud sync access independently.

See test/release.test.js for a two-connection integration test. The synthetic authorization callback used there belongs only in tests.

## Local demonstration only

The SDK has a verifier entry point and a device entry point. Requires ESM, Web Crypto, and a secure origin. From a Node.js project install the local package via `npm install /path/to/QAUTH/sdk`. When working inside this repo, use `./sdk/index.js` and `./sdk/device.js`. Run the full demo through the root server.

```js
import { createVerifier } from '@qauth/sdk'
import { createIdentity, openRequest, signDecision } from '@qauth/sdk/device'

// Each block represents one side of an authenticated transport.
const verifier = createVerifier('https://login.example.com')

// Device, once per registration. Store the private part in encrypted device storage.
const identity = createIdentity()

// Server. Require authenticated enrollment before authorizing this binding.
const registration = verifier.register('user-123', identity.publicKeys)
// Send the registration back over the trusted enrollment channel and pin it locally.
const session = crypto.randomUUID()
const request = await verifier.begin(registration.device, session)
// Display request.code to the initiating browser. Send only request.envelope to the device.

// Device. Open only messages from the configured service over authenticated transport.
const challenge = await openRequest(request.envelope, identity.privateKeys, registration)
// Show origin, account, and number. Call only after explicit user input.
function respond(decision) {
  return signDecision(challenge, decision, identity.privateKeys)
}

// Server. Receive a signed reply on the approval endpoint.
function onReply(reply) {
  verifier.finish(reply)
}
// On the initiating browser's authenticated polling endpoint use the stored request ID
// and server-held session binding. Grant access only when this returns true.
function onPoll() {
  const result = verifier.consume(request.id, session)
  return result.status === 'approved' && result.account === 'user-123'
}
```

Allowed decisions are `approve` and `deny`. Pending results can be polled again. An approved or denied result is consumed once. Invalid signatures, mismatched sessions, revoked keys and expired requests throw. Revoke a device with `verifier.revoke(registration.device)`. Example handlers live in `demo.js`. The demo creates a fresh, short-lived test binding, without real account authentication.

## Scope

- ML-KEM-768 encapsulates a new shared secret. HKDF-SHA-256 derives an AES-256-GCM key for the challenge. The signed ML-DSA-65 payload includes a versioned purpose, service origin, account, device, request identifier, nonce, comparison code, timestamps and decision. Lifetime is 90 seconds.
- The KEM does not authenticate the sender. Use authenticated HTTPS, verified enrollment, trusted origin configuration, user confirmation, an opaque pending-session identifier, and access control. Do not trust a client-selected account or origin. The human-readable code is for comparison only.
- In-memory, single-process implementation for testing. Implement persistent transactional enrollment, atomic challenge consumption across all replicas, per-account throttling, key rotation, revocation and recovery before real deployment. Keep transient secrets out of logs. No independent security audit or FIPS certification.
