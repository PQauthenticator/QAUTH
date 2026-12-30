import { h, Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  ArrowRight,
  Check,
  Copy,
  Monitor,
  Smartphone,
  ShieldCheck,
  X,
  RotateCcw,
} from "lucide";
import { Brand, Icon } from "./ui.jsx";
import { createVerifier } from "../sdk/index.js";
import { createIdentity, openRequest, signDecision } from "../sdk/device.js";

const repo = "https://github.com/PQauthenticator/QAUTH";
const samples = {
  "Local demo": `// Node.js 24.7+ · save as demo.mjs and run node demo.mjs
import { createVerifier } from '@qauth/sdk'
import { createIdentity, openRequest, signDecision } from '@qauth/sdk/device'
import { createInterface } from 'node:readline/promises'

const server = createVerifier('https://atlas.example')
const device = createIdentity()
const binding = server.register('alex@example.com', device.publicKeys)
const session = crypto.randomUUID()
const request = await server.begin(binding.device, session)
const challenge = await openRequest(request.envelope, device.privateKeys, binding)
const prompt = createInterface({ input: process.stdin, output: process.stdout })
const answer = await prompt.question([
  'Browser: ' + request.code,
  'Device: ' + challenge.origin + ' ' + challenge.account + ' ' + challenge.code,
  'Numbers match? Type approve to allow: '
].join('\\n'))
prompt.close()
const decision = answer === 'approve' ? 'approve' : 'deny'
const reply = signDecision(challenge, decision, device.privateKeys)
server.finish(reply)
process.stdout.write('Result: ' + server.consume(request.id, session).status + '\\n')`,
  "Server integration": `// Separate handlers. Configure createAccountService first (see SDK guide).
// The host authenticates the account, checks CSRF and authorizes the device.
async function start(request, device) {
  const challenge = await service.beginLogin(request, device)
  await sendToEnrolledDevice(device, challenge.envelope)
  return { id: challenge.id, code: challenge.code }
}

// Protected device endpoint. A receipt alone never grants access.
function receive(reply) {
  return service.finish(reply)
}

// Original browser session only. Reject errors and unexpected results.
async function complete(request, id) {
  const result = await service.consume(request, id)
  if (result.status !== 'approved') return result.status
  await rotateSessionAndGrantAccess(request, result.account)
  return 'approved'
}`,
};
function Examples() {
  const [tab, choose] = useState("Local demo");
  const [message, feedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(samples[tab]);
      feedback("Copied");
    } catch {
      feedback("Select the code to copy manually");
    }
  }
  return (
    <section class="dev-guide">
      <h2>Integrate QAUTH</h2>
      <p>
        Clone the <a href={repo}>repository</a> and run{" "}
        <code>npm install ./sdk</code> from its root using Node.js 24.7 or
        newer.
      </p>
      <div class="dev-code">
        <div class="dev-tabs">
          {Object.keys(samples).map((name) => (
            <button
              aria-pressed={name === tab}
              onClick={() => {
                choose(name);
                feedback("");
              }}
            >
              {name}
            </button>
          ))}
          <button onClick={copy} aria-label="Copy code">
            <Icon i={Copy} size={16} />
            Copy
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        <pre tabIndex="0">
          <code>{samples[tab]}</code>
        </pre>
      </div>
      <p>
        {tab === "Local demo"
          ? "This example runs both roles in one process with temporary keys. Use it for testing only."
          : "Illustrative handlers. Supply your own authenticated transport, session management and configured account service."}
      </p>
      <h3>Before going live</h3>
      <p>
        QAUTH provides a device factor. Your service authenticates the user,
        verifies enrollment, protects requests against CSRF and manages
        sessions. Require fresh device verification before signing. Grant access
        only after consuming an approved result in the original session.
      </p>
      <a href={repo + "/blob/main/sdk/README.md"}>
        Read the SDK integration guide →
      </a>
    </section>
  );
}
export function Playground() {
  const run = useRef(null);
  const [phase, set] = useState("idle");
  const [seconds, tick] = useState(0);
  const [result, show] = useState(null);
  const pending = phase === "pending";
  const busy = phase === "starting";
  useEffect(() => {
    document.title = "Developer Playground · QAUTH";
    const clear = () => {
      run.current = null;
      show(null);
      set("idle");
    };
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      if (!run.current) return;
      const left = Math.ceil(
        (run.current.challenge.expires - Date.now()) / 1000,
      );
      if (left <= 0) {
        run.current = null;
        set("expired");
      } else tick(left);
    }, 250);
    return () => clearInterval(timer);
  }, [pending]);
  async function start() {
    set("starting");
    show(null);
    try {
      const verifier = createVerifier("https://atlas.example");
      const identity = createIdentity();
      const binding = verifier.register(
        "alex@example.com",
        identity.publicKeys,
      );
      const session = crypto.randomUUID();
      const request = await verifier.begin(binding.device, session);
      const challenge = await openRequest(
        request.envelope,
        identity.privateKeys,
        binding,
      );
      run.current = { verifier, session, request, challenge, identity };
      tick(Math.ceil((challenge.expires - Date.now()) / 1000));
      set("pending");
    } catch {
      run.current = null;
      set("error");
    }
  }
  function respond(decision) {
    if (!run.current) return;
    const { verifier, session, request, challenge, identity } = run.current;
    run.current = null;
    try {
      const reply = signDecision(challenge, decision, identity.privateKeys);
      verifier.finish(reply);
      const { status } = verifier.consume(request.id, session);
      show({ status, bytes: atob(reply.signature).length, id: request.id });
      set("done");
    } catch {
      set(Date.now() >= challenge.expires ? "expired" : "error");
    }
  }
  const active = pending && run.current;
  const approved = result?.status === "approved";
  return (
    <main class="dev">
      <div class="dev-top">
        <a href="/" aria-label="Back to QAUTH">
          <Brand />
        </a>
        <a href={repo + "/tree/main/sdk"}>SDK on GitHub ↗</a>
      </div>
      <h1>Developer Playground</h1>
      <p>
        Try a signed login approval. Both sides run in this browser using
        temporary keys and a fictional account. No vault or real session is
        used.
      </p>
      <div class="dev-split">
        <section>
          <div class="dev-label">
            <Icon i={Monitor} size={18} />
            Example website
          </div>
          <h2>Atlas Workspace</h2>
          <p>alex@example.com</p>
          {active ? (
            <>
              <b class="dev-number">{active.request.code}</b>
              <p>Match this number on the device.</p>
            </>
          ) : (
            <>
              {result && (
                <h3>{approved ? "Sign-in approved" : "Sign-in denied"}</h3>
              )}
              <button class="primary wide" disabled={busy} onClick={start}>
                {phase === "idle"
                  ? "Sign in with QAUTH"
                  : busy
                    ? "Creating request…"
                    : "Try again"}
                <Icon i={result ? RotateCcw : ArrowRight} size={17} />
              </button>
            </>
          )}
        </section>
        <section>
          <div class="dev-label">
            <Icon i={Smartphone} size={18} />
            QAUTH device {active && <span>{seconds}s</span>}
          </div>
          {active ? (
            <>
              <h2>Approve sign-in?</h2>
              <p>
                {active.challenge.origin} · {active.challenge.account}
              </p>
              <b class="dev-number">{active.challenge.code}</b>
              <div class="dev-actions">
                <button class="secondary" onClick={() => respond("deny")}>
                  <Icon i={X} size={17} />
                  Deny
                </button>
                <button class="primary" onClick={() => respond("approve")}>
                  <Icon i={Check} size={17} />
                  Approve
                </button>
              </div>
            </>
          ) : (
            <div aria-live="polite">
              <h2>
                {result
                  ? "Decision signed"
                  : phase === "expired"
                    ? "Request expired"
                    : phase === "error"
                      ? "Demo unavailable"
                      : "Waiting for a request"}
              </h2>
              <p>
                {result
                  ? "The device signed your " +
                    (approved ? "approval" : "denial") +
                    " with ML-DSA-65."
                  : phase === "error"
                    ? "Verification could not complete. Try again in a current browser over HTTPS."
                    : phase === "expired"
                      ? "Start a new sign-in to continue."
                      : "Start a sign-in on Atlas, then compare the two numbers before approving."}
              </p>
            </div>
          )}
        </section>
      </div>
      <section class="dev-trace" aria-live="polite">
        <div class="dev-label">
          <Icon i={ShieldCheck} size={18} />
          Verification log
        </div>
        <p>
          {active || result
            ? "ML-KEM-768 · Encrypted request opened and account matched."
            : "Start a request to see key exchange and signature verification."}
        </p>
        {result && (
          <>
            <p>
              ML-DSA-65 · Signature verified (
              {result.bytes.toLocaleString("en-US")} bytes)
            </p>
            <p>Result consumed once · {result.status}</p>
            <p>Request ID · {result.id}</p>
          </>
        )}
      </section>
      <p>
        Have a second device? <a href="/demo">Open the pairing demo →</a>
      </p>
      <Examples />
    </main>
  );
}
