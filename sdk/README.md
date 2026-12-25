# @qauth/sdk 0.1.0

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
