import { SecurityCenter } from './center.jsx'
import { CloudSettings } from './cloud.jsx'
import { h, Fragment } from 'preact'
import { useState, useEffect, useRef } from 'preact/hooks'
import {
  Bell,
  Download,
  Fingerprint,
  Database,
  Share,
  Smartphone,
  Check,
  ShieldCheck,
} from 'lucide'
import { Icon, Sheet, SecretField } from './ui.jsx'
import { webApp } from './passkey.js'
import { SecurityTools } from './devices.jsx'
import { readKeePass } from './keepass.js'

const apple =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const installed = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches
let prompt
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  prompt = e
  window.dispatchEvent(new Event('qauthinstall'))
})
window.addEventListener('appinstalled', () => {
  prompt = null
  window.dispatchEvent(new Event('qauthinstall'))
})
export function Install() {
  const [visible, set] = useState(false),
    [done, finish] = useState(installed()),
    [can, change] = useState(!!prompt)
  useEffect(() => {
    const sync = () => {
      change(!!prompt)
      finish(installed())
    }
    const complete = () => {
      finish(true)
      set(false)
    }
    window.addEventListener('qauthinstall', sync)
    window.addEventListener('appinstalled', complete)
    return () => {
      window.removeEventListener('qauthinstall', sync)
      window.removeEventListener('appinstalled', complete)
    }
  }, [])
  if (done || window.Capacitor?.isNativePlatform?.()) return null
  async function install() {
    if (!prompt) {
      set(true)
      return
    }
    const event = prompt
    prompt = null
    change(false)
    try {
      await event.prompt()
      if ((await event.userChoice).outcome === 'accepted') finish(true)
    } catch {
      set(true)
    }
  }
  return (
    <>
      <button class="install" aria-label="Install QAUTH" onClick={install} type="button">
        <Icon i={can ? Download : Smartphone} size={18} />
        <span>
          Install<span class="install-name"> QAUTH</span>
        </span>
      </button>
      {visible && (
        <Sheet title="Add to Home Screen" close={() => set(false)}>
          {!webApp ? (
            <p>
              Open the hosted QAUTH website over HTTPS on your phone. This downloaded preview cannot
              be installed or receive push alerts.
            </p>
          ) : (
            <>
              <p>
                Install QAUTH before creating your vault. The installed app may use separate storage
                from this browser.
              </p>
              {(apple || !/Android/.test(navigator.userAgent)) && (
                <>
                  <h3>
                    <Icon i={Share} size={18} />
                    iPhone & iPad
                  </h3>
                  <p>
                    Open in Safari. Tap Share, then Add to Home Screen. Turn on Open as Web App if
                    shown, then tap Add.
                  </p>
                </>
              )}
              {!apple && (
                <>
                  <h3>
                    <Icon i={Download} size={18} />
                    Android
                  </h3>
                  <p>
                    Open in Chrome. Tap the three-dot menu, then Add to Home screen and Install.
                  </p>
                </>
              )}
              {!apple && !/Android/.test(navigator.userAgent) && (
                <p>On desktop, use the install icon in the address bar of Chrome or Edge.</p>
              )}
              <small>For sign-in alerts, open the installed app and go to Settings.</small>
            </>
          )}
          <button class="secondary wide" onClick={() => set(false)}>
            Got it
          </button>
        </Sheet>
      )}
    </>
  )
}

async function post(path, data = {}) {
  const r = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  })
  if (!r.ok) throw Error()
  return r.json()
}
export async function subscription() {
  try {
    if (
      !webApp ||
      !('serviceWorker' in navigator) ||
      Notification.permission !== 'granted' ||
      localStorage.getItem('qauth.push') !== 'on'
    )
      return
    const reg = await navigator.serviceWorker.getRegistration()
    return (await reg?.pushManager?.getSubscription())?.toJSON()
  } catch {
    return
  }
}
function Alerts() {
  const [ready, setReady] = useState(null),
    [enabled, setEnabled] = useState(false),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState('')
  const supported =
    webApp &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    (!apple || installed())
  useEffect(() => {
    if (!supported) return
    Promise.all([
      subscription(),
      Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(reject, 6500)),
      ]),
    ])
      .then(([sub, reg]) => {
        setReady({ reg })
        setEnabled(!!sub)
      })
      .catch(() =>
        setNote('Push setup is unavailable. Reconnect or check the server configuration.'),
      )
  }, [])
  async function toggle(test = false) {
    setBusy(true)
    setNote('')
    try {
      const manager = ready.reg.pushManager
      if (test) {
        const sub = await subscription()
        if (!sub) {
          setEnabled(false)
          throw Error()
        }
        const result = await post('push-test', { subscription: sub })
        if (result.expired) {
          await (await manager.getSubscription())?.unsubscribe()
          setEnabled(false)
          setNote('Subscription expired. Enable alerts again.')
          return
        }
        setNote(
          result.accepted
            ? 'The push service accepted your test alert. Check your notifications.'
            : 'The push service declined the alert. Try enabling alerts again.',
        )
      } else if (enabled) {
        localStorage.removeItem('qauth.push')
        await (await manager.getSubscription())?.unsubscribe()
        setEnabled(false)
        setNote('Alerts turned off.')
      } else {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') {
          setNote('Allow notifications in your browser or device settings, then try again.')
          return
        }
        const { publicKey } = await post('push-key')
        if (!publicKey) throw Error()
        const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
          c.charCodeAt(0),
        )
        let sub = await manager.getSubscription()
        if (sub && String(new Uint8Array(sub.options.applicationServerKey)) !== String(key)) {
          await sub.unsubscribe()
          sub = null
        }
        if (!sub)
          sub = await manager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: key,
          })
        if (!sub) throw Error()
        localStorage.setItem('qauth.push', 'on')
        setEnabled(true)
        setNote('Alerts enabled. Send a test or pair a browser in Approvals.')
      }
    } catch {
      setNote('Could not update alerts. Check permissions and your connection.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="setting">
      <h2>
        <Icon i={Bell} />
        Sign-in alerts
      </h2>
      <p>
        {!supported
          ? apple && !installed()
            ? 'Open QAUTH from the Home Screen on iOS 16.4 or later to enable alerts.'
            : 'Use the HTTPS app in a browser that supports Web Push.'
          : 'Get a notification when your paired browser requests approval. No codes or account details appear on the lock screen.'}
      </p>
      {supported && (
        <div class="actions">
          <button class="secondary" disabled={!ready || busy} onClick={() => toggle()}>
            {enabled ? 'Turn off alerts' : 'Enable alerts'}
          </button>
          {enabled && (
            <button class="secondary" disabled={busy} onClick={() => toggle(true)}>
              Send test
            </button>
          )}
        </div>
      )}
      {note && <p role="status">{note}</p>}
    </section>
  )
}
function ImportSheet({ vault, save, close }) {
  const [preview, set] = useState(null),
    [busy, wait] = useState(false),
    [error, err] = useState('')
  async function submit(e) {
    e.preventDefault()
    wait(true)
    err('')
    const form = e.currentTarget
    try {
      if (preview) {
        await save(preview)
        close()
        return
      }
      const next = await readKeePass(
        form.db.files[0],
        form.password.value,
        form.keyfile.files[0],
        vault.data,
      )
      form.reset()
      set(next)
    } catch (e) {
      err(
        e.userMessage ||
          (e.message === 'LIMIT'
            ? 'File or key settings exceed the mobile limits.'
            : 'Could not open this database. Check the password, key file and KDBX format.'),
      )
    } finally {
      wait(false)
    }
  }
  return (
    <Sheet title="Import from KeePass" close={close}>
      <form onSubmit={submit} autoComplete="off">
        {preview ? (
          <>
            <p>
              Review the entries before adding them to your vault. Existing items will stay
              unchanged.
            </p>
            <h3>
              {preview.passwords.length} passwords · {preview.codes.length} codes
            </h3>
            <p>{preview.skipped} duplicate or unsupported items skipped.</p>
          </>
        ) : (
          <>
            <p>
              Choose a trusted KDBX 3 or 4 database up to 8 MB. Only passwords and standard TOTP
              links are imported. No files leave this device.
            </p>
            <label>
              Database
              <input type="file" name="db" accept=".kdbx" />
            </label>
            <SecretField
              required={false}
              name="password"
              label="KeePass password"
              autoComplete="off"
            />
            <label>
              Key file (optional)
              <input type="file" name="keyfile" />
            </label>
          </>
        )}
        {error && (
          <p role="alert" class="danger">
            {error}
          </p>
        )}
        <button
          class="primary wide"
          disabled={busy || !!(preview && !preview.passwords.length && !preview.codes.length)}
        >
          {busy ? 'Please wait…' : preview ? 'Import entries' : 'Review import'}
        </button>
      </form>
    </Sheet>
  )
}
export function Settings({ vault, save, sync, editPassword }) {
  const [modal, show] = useState('')
  return (
    <div class="settings">
      <SecurityCenter vault={vault} sync={sync} editPassword={editPassword} />
      {location.hostname !== 'www.qauth.tech' && <Install />}
      {!vault.demo && <CloudSettings vault={vault} sync={sync} />}
      {!vault.demo && <SecurityTools sync={sync} vault={vault} />}
      {!vault.demo && <Alerts />}
      <section class="setting">
        <h2>
          <Icon i={Database} />
          KeePass
        </h2>
        <p>Import passwords and TOTP codes from a KeePass or KeePassXC database on this device.</p>
        <button class="secondary" onClick={() => show('import')}>
          Import KDBX
        </button>
      </section>
      <section class="setting">
        <h2>
          <Icon i={ShieldCheck} />
          Local storage
        </h2>
        <p>
          QAUTH locks after 2 minutes of inactivity or 30 seconds in the background. Clearing site
          data deletes the vault. Keep a separate backup.
        </p>
        <small>QAUTH · Test accounts only</small>
        {location.protocol === 'https:' && (
          <a class="link" href="/privacy.html" target="_blank" rel="noopener noreferrer">
            Privacy policy &amp; account deletion
          </a>
        )}
      </section>
      {modal === 'import' && <ImportSheet vault={vault} save={save} close={() => show('')} />}
    </div>
  )
}
