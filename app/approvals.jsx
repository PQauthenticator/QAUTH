import { h } from 'preact'
import { useEffect, useState, useRef } from 'preact/hooks'
import {
  ShieldCheck,
  MonitorSmartphone,
  Check,
  X,
  ChevronRight,
  ExternalLink,
  Smartphone,
  KeyRound,
} from 'lucide'
import { Brand, Icon, useTime } from './ui.jsx'
import { demoService, demoAccount } from '../demo.js'
import { openRequest, signDecision } from '../sdk/device.js'
import { subscription } from './mobile.jsx'
const isolated =
  location.protocol === 'file:' ||
  !!window.Capacitor?.isNativePlatform?.() ||
  location.protocol === 'capacitor:'
const origin = isolated ? 'https://demo.qauth.test' : location.origin
const local = isolated ? demoService(origin) : null
async function api(path, data) {
  if (local) return local(path, data)
  const res = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw Error()
  return res.json()
}
function Countdown({ until }) {
  const t = useTime()
  return <span class="badge">{Math.max(0, Math.ceil((until - t) / 1000))}s</span>
}
function Result({ status, reset }) {
  const success = status === 'approved',
    deny = status === 'denied'
  return (
    <section class="panel center">
      <div class={'emblem ' + (success ? '' : 'warn')}>
        <Icon i={success ? Check : X} size={34} />
      </div>
      <h2>
        {success ? 'Sign-in approved' : deny ? 'Sign-in denied' : 'Request could not be completed'}
      </h2>
      <p>
        {success || deny
          ? 'ML-DSA-65 signature verified. ' +
            (success ? 'You’re signed in to the demo account.' : 'No session was started.')
          : 'Check your connection and start a new request before the timer runs out.'}
      </p>
      <button class="secondary wide" onClick={reset}>
        Start over
      </button>
    </section>
  )
}
const slot = 'qauth.pending.v2'
function restore(demo) {
  if (demo || isolated) return {}
  try {
    const r = JSON.parse(localStorage.getItem(slot))
    if (r?.until > Date.now() && r.binding.origin === origin && r.binding.account === demoAccount)
      return r
    localStorage.removeItem(slot)
  } catch {}
  return {}
}
export function Approvals({ identity, demo }) {
  const [state, set] = useState(() => restore(demo)),
    [busy, wait] = useState(false)
  const active = useRef(true)
  useEffect(
    () => () => {
      active.current = false
    },
    []
  )
  const clear = () => {
    if (!demo && !isolated && JSON.parse(localStorage.getItem(slot))?.access === state.access)
      localStorage.removeItem(slot)
  }
  const fail = () => {
    clear()
    set({ status: 'error' })
  }
  async function start(single) {
    wait(true)
    try {
      const sub = demo || single || isolated ? null : await subscription()
      const r = await api('new', {
        keys: identity.publicKeys,
        single,
        subscription: sub,
      })
      if (r.binding.origin !== origin || r.binding.account !== demoAccount) throw Error()
      if (active.current) {
        if (!single && !demo && !isolated) {
          r.alert = !!sub
          localStorage.setItem(slot, JSON.stringify({ ...r, until: r.until + 90000 }))
        }
        set(r)
      }
    } catch {
      fail()
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (!state.access || state.challenge) return
    let stop = false,
      timer
    async function poll() {
      try {
        const { envelope } = await api('poll', { access: state.access })
        if (stop) return
        if (!envelope) {
          timer = setTimeout(poll, 1700)
          return
        }
        const challenge = await openRequest(envelope, identity.privateKeys, state.binding)
        if (state.code && (state.code !== challenge.code || state.id !== challenge.id)) throw Error()
        if (!stop) set({ ...state, challenge })
      } catch {
        if (!stop) fail()
      }
    }
    poll()
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [state])
  const c = state.challenge
  useEffect(() => {
    if (!c) return
    const timer = setTimeout(fail, Math.max(0, c.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [c])
  async function decide(decision) {
    if (busy || !active.current) return
    wait(true)
    try {
      const reply = signDecision(c, decision, identity.privateKeys)
      const r = await api('finish', { reply, access: state.access })
      const result = state.session ? await api('status', { id: c.id, session: state.session }) : r
      clear()
      set({ status: result.status })
    } catch {
      fail()
    } finally {
      wait(false)
    }
  }
  const reset = () => {
    if (state.access && !isolated) api('cancel', { access: state.access }).catch(() => {})
    clear()
    set({})
  }
  if (state.status) return <Result status={state.status} reset={reset} />
  if (c)
    return (
      <section class="panel center">
        <div class="row">
          <span class="tag">{state.session ? 'SINGLE-DEVICE TEST' : 'BROWSER REQUEST'}</span>
          <Countdown until={c.expires} />
        </div>
        <div class="emblem">
          <Icon i={MonitorSmartphone} size={32} />
        </div>
        <h2>Are you trying to sign in?</h2>
        <p class="origin">
          {c.origin}
          <br />
          {c.account}
        </p>
        <div class="number">{c.code}</div>
        <p>
          {state.session
            ? 'You started this request on this device.'
            : 'Only approve if this number matches the one in your browser.'}
        </p>
        <div class="actions">
          <button class="secondary danger" disabled={busy} onClick={() => decide('deny')}>
            <Icon i={X} />
            Deny
          </button>
          <button class="primary" disabled={busy} onClick={() => decide('approve')}>
            <Icon i={Check} />
            Approve
          </button>
        </div>
        <small>ML-KEM-768 · ML-DSA-65</small>
      </section>
    )
  if (state.pair)
    return (
      <section class="panel center">
        <div class="row">
          <span class="tag">PAIRING</span>
          <Countdown until={state.until} />
        </div>
        <h2>Pair your browser</h2>
        <p>
          Open this address in another browser and enter the one-time code below.{' '}
          {state.alert
            ? 'QAUTH will request a push alert. If it does not arrive, reopen Approvals.'
            : 'Keep this screen open.'}
        </p>
        <a href="/demo" target="_blank" rel="noopener">
          {origin}/demo <Icon i={ExternalLink} size={15} />
        </a>
        <div class="number pair">{state.pair.match(/.{4}/g).join(' ')}</div>
        <button class="secondary wide" onClick={reset}>
          Cancel
        </button>
      </section>
    )
  return (
    <section class="panel center">
      <div class="emblem">
        <Icon i={ShieldCheck} size={34} />
      </div>
      <h2>Try sign-in approval</h2>
      <p>
        {isolated
          ? 'In this demo, the app and the verifier run on the same device.'
          : 'Start a demo sign-in and sign the request with the private key on this device.'}
      </p>
      <button class="primary wide" disabled={busy || !!state.access} onClick={() => start(true)}>
        <Icon i={Smartphone} />
        Send test request
      </button>
      {!isolated && (
        <button class="secondary wide" disabled={busy} onClick={() => start(false)}>
          <Icon i={MonitorSmartphone} />
          Try another browser
        </button>
      )}
      <div class="meta">
        <div>
          <Icon i={KeyRound} />
          Key exchange<b>ML-KEM-768</b>
        </div>
        <div>
          <Icon i={ShieldCheck} />
          Digital signature<b>ML-DSA-65</b>
        </div>
      </div>
    </section>
  )
}
export function DesktopDemo() {
  const [state, set] = useState({}),
    [error, err] = useState(''),
    [busy, wait] = useState(false)
  async function start(e) {
    e.preventDefault()
    wait(true)
    err('')
    try {
      set(
        await api('start', {
          pair: e.target.pair.value.replace(/\s/g, '').toUpperCase(),
        })
      )
    } catch {
      err('This code is invalid or has expired.')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (!state.session) return
    let stopped = false,
      timer
    async function poll() {
      try {
        const r = await api('status', { session: state.session, id: state.id })
        if (stopped) return
        if (r.status === 'pending') timer = setTimeout(poll, 1600)
        else set(r)
      } catch {
        if (!stopped) set({ status: 'error' })
      }
    }
    poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [state])
  return (
    <main class="solo">
      <Brand />
      <span class="tag">DEVELOPER SDK · DEMO</span>
      {state.status ? (
        <Result status={state.status} reset={() => set({})} />
      ) : state.session ? (
        <div class="panel center">
          <Countdown until={state.expires} />
          <h2>Match the number</h2>
          <div class="number">{state.code}</div>
          <p>If this number matches the one in QAUTH, approve the sign-in on your device.</p>
        </div>
      ) : (
        <form
          class="panel"
          onSubmit={start}
          onInvalidCapture={(e) => {
            e.preventDefault()
            err('Enter your pairing code.')
          }}
        >
          <h2>Sign in with QAUTH</h2>
          <p>In QAUTH, open Approvals and select “Try another browser”.</p>
          <label>
            Pairing code
            <input
              name="pair"
              placeholder="XXXX XXXX XXXX"
              required
              maxLength={18}
              autoComplete="off"
            />
          </label>
          <p class="danger">{error}</p>
          <button disabled={busy} class="primary wide">
            Start sign-in
            <Icon i={ChevronRight} />
          </button>
        </form>
      )}
    </main>
  )
}
