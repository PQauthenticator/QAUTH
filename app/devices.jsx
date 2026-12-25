import { h, Fragment } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import QRCode from 'qrcode'
import {
  ShieldCheck,
  Download,
  ScanQrCode,
  Smartphone,
  FileKey2,
  Check,
  Copy,
  RefreshCw,
} from 'lucide'
import { Icon, Sheet, useTime } from './ui.jsx'
import { CameraView } from './editor.jsx'
import { identifier } from '../sdk/account.js'
import { manage } from './members.js'
import { SecretField } from './ui.jsx'
import { authenticate } from './access.js'
import { downloadBackup, portable } from './secure.js'
import { createInvite, parseLink, verifyOffer, sendCopy, receiveCopy } from '../sdk/transfer.js'

async function call(path, body) {
  const res = await fetch('/api/copy-' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw Error()
  return res.json()
}
function TimeLeft({ until }) {
  const now = useTime()
  return <span class="badge">{Math.max(0, Math.ceil((until - now) / 1000))}s</span>
}
export function Receive({ done, close }) {
  const [invite, set] = useState(null),
    [error, err] = useState(''),
    [copied, copy] = useState(false)
  const onDone = useRef(done)
  onDone.current = done
  useEffect(() => {
    let stopped = false,
      session,
      timer
    async function poll() {
      try {
        if (stopped) return
        const { packet } = await call('take', {
          id: session.offer.id,
          read: session.read,
        })
        if (stopped) return
        if (!packet) {
          timer = setTimeout(poll, 2400)
          return
        }
        const result = await receiveCopy(session, packet)
        const data = portable(result)
        if (result.cloud) {
          const c = result.cloud
          if (
            c.v !== 2 ||
            c.dirty ||
            !Number.isSafeInteger(c.rev) ||
            c.rev < 1 ||
            !/^[a-zA-Z0-9_-]{32}$/.test(c.generation) ||
            !Array.isArray(c.devices) ||
            !c.devices.some((m) => m.id === c.device) ||
            (await identifier(c.member.publicKeys.dsa)) !== c.device
          )
            throw Error()
          data.cloud = c
        }
        if (!stopped) onDone.current(data)
      } catch {
        if (!stopped) err('This transfer expired or could not be verified. Start a new transfer.')
      }
    }
    ;(async () => {
      try {
        session = await createInvite(location.origin)
        const { offer, read, writer, text, link } = session
        const fingerprint = await verifyOffer(location.origin, link, offer)
        const qr = await QRCode.toDataURL(text, {
          width: 440,
          margin: 4,
          errorCorrectionLevel: 'M',
        })
        if (stopped) return
        await call('open', { id: offer.id, offer, read, writer })
        if (stopped) return
        set({ qr, text, fingerprint, expires: offer.expires })
        poll()
      } catch {
        if (!stopped) err('Could not start a transfer. Check your connection and try again.')
      }
    })()
    return () => {
      stopped = true
      clearTimeout(timer)
      if (session) {
        session.keys.secretKey.fill(0)
        session.link.secret.fill(0)
        call('cancel', { id: session.offer.id, read: session.read }).catch(() => {})
      }
    }
  }, [])
  return (
    <div class="transfer">
      <div class="row">
        <h2>Receive a vault</h2>
        {invite && <TimeLeft until={invite.expires} />}
      </div>
      {error ? (
        <p role="alert" class="danger">
          {error}
        </p>
      ) : invite ? (
        <>
          <p>
            On your current device, open Settings, then Transfer to device. Scan this QR code and
            compare the numbers.
          </p>
          <img class="invite" alt="One-time device transfer QR code" src={invite.qr} />
          <strong class="fingerprint">{invite.fingerprint}</strong>
          <details>
            <summary>Use a transfer code instead</summary>
            <code class="linktext">{invite.text}</code>
            <button
              class="secondary wide"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(invite.text)
                  copy(true)
                } catch {}
              }}
            >
              {copied ? 'Copied' : 'Copy transfer code'}
            </button>
          </details>
          <small>Keep this page open. Only share this QR code with your own device.</small>
        </>
      ) : (
        <p>Preparing a one-time code…</p>
      )}
      <button class="link wide" onClick={close}>
        Cancel
      </button>
    </div>
  )
}
function Send({ vault, close, sync }) {
  const [target, set] = useState(null),
    [scan, camera] = useState(false),
    [busy, wait] = useState(false),
    [error, err] = useState(''),
    [linkCloud, grant] = useState(false),
    [sent, finish] = useState(false)
  const active = useRef(true)
  useEffect(
    () => () => {
      active.current = false
    },
    [],
  )
  async function lookup(text) {
    camera(false)
    err('')
    wait(true)
    try {
      const link = await parseLink(text.trim())
      const offer = await call('find', { id: link.id })
      const fingerprint = await verifyOffer(location.origin, link, offer)
      set({ link, offer, fingerprint })
    } catch {
      err('Invalid or expired transfer code. Use a code from your other device.')
    } finally {
      wait(false)
    }
  }
  async function approve(e) {
    e.preventDefault()
    const code = e.currentTarget.admin?.value
    wait(true)
    err('')
    try {
      const { data } = await authenticate(vault.record)
      if (!active.current) return
      const { link, offer } = target
      if (linkCloud && (!data.cloud || data.cloud.dirty)) throw Error()
      if (!linkCloud) delete data.cloud
      else {
        const result = await manage(code, data, 'add')
        if (!active.current) return
        await sync.apply({ ...vault.data, cloud: result.cloud })
        data.cloud = result.grant
      }
      const packet = await sendCopy(location.origin, link, offer, data)
      if (!active.current) return
      if (packet.body.length >= 720000) {
        err('This vault is too large to transfer. Use an encrypted backup instead.')
        return
      }
      await call('send', { id: link.id, write: link.write, packet })
      finish(true)
    } catch {
      err(
        'Could not finish. Check the key, sync and timer. Remove any unfinished registration in Manage cloud account.',
      )
    } finally {
      wait(false)
    }
  }
  return (
    <Sheet
      title={sent ? 'Encrypted copy sent' : 'Transfer to device'}
      close={() => !busy && close()}
    >
      {sent ? (
        <>
          <p>
            {linkCloud
              ? 'Finish setup on the new device. Remove any unfinished registration in Manage cloud account.'
              : 'Finish setup on your new device. This copy stays local on the new device.'}
          </p>
          <button class="primary wide" onClick={close}>
            Done
          </button>
        </>
      ) : target ? (
        <>
          <p>Compare this number on both screens. Only approve a device you control.</p>
          <div class="number pair center fingerprint">{target.fingerprint}</div>
          <p>
            This sends a copy of {vault.data.codes.length} codes and {vault.data.passwords.length}{' '}
            passwords. Your private device keys stay here.
          </p>
          {vault.data.cloud?.v === 2 && (
            <label class="grantcloud">
              <input
                type="checkbox"
                checked={linkCloud}
                disabled={busy}
                onChange={(e) => grant(e.currentTarget.checked)}
              />
              Link this device to cloud sync
            </label>
          )}
          <form onSubmit={approve} autoComplete="off">
            {linkCloud && (
              <>
                <p>
                  Only link a device you control. It can read and update this account until removed.
                </p>
                <SecretField
                  name="admin"
                  label="Original account recovery key"
                  autoComplete="off"
                  spellCheck={false}
                />
              </>
            )}
            <TimeLeft until={target.offer.expires} />
            <button type="submit" disabled={busy} class="primary wide">
              {linkCloud ? 'Approve cloud link' : 'Numbers match \u00b7 Approve'}
            </button>
          </form>
          <button class="link wide" disabled={busy} onClick={close}>
            Cancel
          </button>
        </>
      ) : scan ? (
        <>
          <CameraView
            onRead={lookup}
            error={(msg) => {
              camera(false)
              err(msg)
            }}
          />
          <button class="link wide" onClick={() => camera(false)}>
            Enter manually
          </button>
        </>
      ) : (
        <>
          <p>
            Open QAUTH on the new device and choose Receive a vault. Never scan a code sent by
            someone else.
          </p>
          <button
            class="secondary wide"
            disabled={busy}
            onClick={() => {
              camera(true)
              err('')
            }}
          >
            <Icon i={ScanQrCode} />
            Scan transfer QR
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              lookup(e.currentTarget.pair.value)
            }}
          >
            <label>
              Transfer code
              <input
                name="pair"
                placeholder="QAUTH1.…"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                maxLength={60}
              />
            </label>
            <button class="primary wide" disabled={busy}>
              Compare devices
            </button>
          </form>
        </>
      )}
      {error && (
        <p role="alert" class="danger">
          {error}
        </p>
      )}
    </Sheet>
  )
}
export function SecurityTools({ vault, sync }) {
  const [send, show] = useState(false),
    [note, set] = useState('')
  return (
    <>
      <section class="setting">
        <h2>
          <Icon i={ShieldCheck} />
          Passkey required
        </h2>
        <p>
          Device verification unlocks your vault. Keep your recovery key separate from your backup.
        </p>
        <span class="tag">PASSKEY · PRF</span>
      </section>
      <section class="setting">
        <h2>
          <Icon i={FileKey2} />
          Encrypted backup
        </h2>
        <p>
          {vault.data.cloud
            ? 'Optional local snapshot. It contains encrypted account credentials. Anyone with this file and its key may access your cloud vault. Store them separately.'
            : 'Save a fresh copy after each change. To restore on another device, you need this file and your recovery key.'}
        </p>
        <button
          class="secondary"
          onClick={() => {
            downloadBackup(vault.record)
            set('Check your downloads for the .qauth file.')
          }}
        >
          <Icon i={Download} size={17} />
          Download backup
        </button>
        {note && <small role="status">{note}</small>}
      </section>
      <section class="setting">
        <h2>
          <Icon i={Smartphone} />
          Another device
        </h2>
        <p>
          {vault.data.cloud
            ? vault.data.cloud.dirty
              ? 'Sync changes before linking a device.'
              : 'Send a local copy. Protected accounts can also link the new device using the original recovery key.'
            : 'Approve an independent encrypted copy with your passkey.'}
        </p>
        <button class="secondary" disabled={!!vault.data.cloud?.dirty} onClick={() => show(true)}>
          Transfer to device
        </button>
      </section>
      {send && <Send sync={sync} vault={vault} close={() => show(false)} />}
    </>
  )
}
