import { prepareRestore } from './members.js'
import { Smartphone, CloudDownload } from 'lucide'
import { h, Fragment } from 'preact'
import { useEffect, useState, useRef } from 'preact/hooks'
import {
  Fingerprint,
  ShieldCheck,
  FileKey2,
  KeyRound,
  LockKeyhole,
  Download,
  Check,
  ScanQrCode,
} from 'lucide'
import { Secret } from 'otpauth'
import { AboutLink, Brand, Icon, SecretField } from './ui.jsx'
import { Install } from './mobile.jsx'
import { Receive } from './devices.jsx'
import { unlock, storageKey, parseAccount } from './vault.js'
import { createIdentity } from '../sdk/device.js'
import { supported, hasPasskey, openWithPasskey } from './passkey.js'
import { authenticate, createPasskey } from './access.js'
import {
  commitVault,
  saveSecure,
  migrationBackup,
  downloadBackup,
  portable,
  recover,
  recoveryBytes,
  recoveryCode,
} from './secure.js'

function load() {
  try {
    const record = localStorage.getItem(storageKey)
    if (!record) return { record: null, v: 0 }
    const v = JSON.parse(record).v
    if (v !== 1 && v !== 2) throw Error()
    return { record, v }
  } catch {
    return { v: -1 }
  }
}
const blank = () => ({ codes: [], passwords: [] })
export function Welcome({ enter, accounts }) {
  const [source, update] = useState(load),
    [stage, go] = useState('home'),
    [busy, wait] = useState(false),
    [error, err] = useState(''),
    [pending, set] = useState(null)
  const [full, setFull] = useState(false)
  const alternate = location.hostname === 'www.qauth.tech'
  const [copied, copy] = useState(false)
  const { v, record } = source,
    old = v === 1,
    locked = v === 2
  const active = useRef(true),
    epoch = useRef(0)
  function reset() {
    epoch.current++
    setFull(false)
    set(null)
    wait(false)
    err('')
    go('home')
    copy(false)
    update(load())
  }
  useEffect(() => {
    let hidden = 0,
      id
    const sync = (e) => {
      if (!e.key || e.key === storageKey) reset()
    }
    const visibility = () => {
      if (document.hidden) hidden = Date.now()
      else {
        if (hidden && Date.now() - hidden >= 30000) reset()
        hidden = 0
      }
    }
    window.addEventListener('storage', sync)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', reset)
    if (stage !== 'home') id = setTimeout(reset, 300000)
    return () => {
      clearTimeout(id)
      window.removeEventListener('storage', sync)
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', reset)
    }
  }, [stage])
  useEffect(
    () => () => {
      active.current = false
      epoch.current++
    },
    [],
  )
  function prepare(data, reason) {
    set({ data, code: recoveryCode(), reason })
    err('')
    go('key')
  }
  async function task(action, success, message) {
    if (busy) return
    const now = epoch.current
    wait(true)
    err('')
    try {
      const result = await action()
      if (active.current && now === epoch.current) success(result)
    } catch (e) {
      if (now === epoch.current && e.message === 'FULL') {
        setFull(true)
        err('Ten devices are linked. Remove a device in Settings or explicitly reset links below.')
        return
      }
      if (now === epoch.current)
        err(
          e.message === 'NO_PRF'
            ? 'This passkey does not support PRF. Choose another provider or a compatible security key.'
            : message,
        )
    } finally {
      if (now === epoch.current) wait(false)
    }
  }
  function migrate(pass) {
    task(
      () => (pass === null ? openWithPasskey(record) : unlock(pass, record)),
      (vault) => prepare(portable(vault.data), 'upgrade'),
      'Could not verify the previous vault. Check your credentials.',
    )
  }
  function verify(e) {
    e.preventDefault()
    const input = e.currentTarget.recovery.value
    try {
      const expected = recoveryBytes(pending.code)
      if (!recoveryBytes(input).every((x, i) => x === expected[i])) throw Error()
      err('')
      go('passkey')
    } catch {
      err('The recovery key does not match. Check all eight groups.')
    }
  }
  function exportForUpgrade() {
    task(
      () => migrationBackup(pending.data, pending.code),
      (backup) => {
        set({ backup })
        go('exported')
      },
      'Could not prepare a backup. Your original vault is unchanged.',
    )
  }
  function finish() {
    task(
      async () => {
        const checkEpoch = epoch.current
        const vault = await createPasskey(pending.data, pending.code)
        if (pending.join) {
          if (checkEpoch !== epoch.current || !active.current) throw Error()
          vault.data.cloud = await pending.join()
          vault.record = await saveSecure(vault)
        }
        return vault
      },
      (vault) => {
        commitVault(record, vault)
        set({ vault })
        go('ready')
      },
      'Setup did not finish. Use a PRF-compatible passkey and check storage permissions. Your previous vault was not overwritten.',
    )
  }
  function restore(e) {
    e.preventDefault()
    const form = e.currentTarget,
      file = form.backup?.files?.[0],
      code = form.recovery.value
    task(
      async () => {
        if (!locked && (!file || file.size > 12 * 1024 * 1024)) throw Error()
        return recover(locked ? record : await file.text(), code, locked)
      },
      (data) => {
        if (data.cloud) {
          set({ data, code, reason: 'resume' })
          go('passkey')
        } else prepare(data, 'restore')
      },
      'Could not decrypt the vault. Check your recovery key and backup.',
    )
  }
  function cloudRestore(e) {
    e.preventDefault()
    const code = e.currentTarget.recovery.value
    const replace = !!e.currentTarget.resetLinks?.checked
    task(
      () => prepareRestore(code, location.origin, undefined, replace),
      ({ entries, join }) => {
        set({ data: entries, code, join, reason: 'resume' })
        go('passkey')
      },
      'Could not restore a cloud account. Check your connection and the original account recovery key. If ten devices are linked, remove one first.',
    )
  }
  function demo() {
    const data = {
      identity: createIdentity(),
      codes: accounts.map(([issuer]) =>
        parseAccount(new Secret({ size: 20 }).base32, issuer, 'demo@qauth.test'),
      ),
      passwords: [
        {
          issuer: 'QAUTH Demo',
          label: 'demo@qauth.test',
          password: 'Example-only-2026',
          id: crypto.randomUUID(),
        },
      ],
    }
    enter({ demo: true, data })
  }
  const passkeyButton = (
    <button
      class="primary wide"
      disabled={busy || !supported}
      onClick={() =>
        task(
          () => authenticate(record),
          enter,
          'Could not verify your passkey. Try again or use your recovery key.',
        )
      }
    >
      <Icon i={Fingerprint} />
      Unlock with passkey
    </button>
  )
  return (
    <main class="welcome">
      {stage === 'home' && <AboutLink home desktop />}
      <section class="hero">
        <div class="row">
          <Brand />
          <div class="home-actions">
            {!alternate && <Install />}
            {stage === 'home' && <AboutLink home />}
          </div>
        </div>
        <img class="chip" src="chip.svg" alt="" />
        <div class="foot">
          <span>
            <i />
            ML-DSA-65
          </span>
          <span>
            <i />
            ML-KEM-768
          </span>
        </div>
      </section>
      <section class="setup">
        {stage === 'home' && (
          <>
            <div class="tag">
              <Icon i={locked ? LockKeyhole : ShieldCheck} size={16} />
              {locked ? 'VAULT LOCKED' : old ? 'VAULT UPGRADE' : 'LOCAL BY DEFAULT'}
            </div>
            <a class="beta-register" href="/beta.html">
              Register for closed Android Beta
            </a>
            {alternate && v > 0 && (
              <aside class="local-warning" role="note">
                <strong>This vault is on www.qauth.tech</strong>
                <p>
                  Unlock here and download a fresh encrypted backup from Settings. Keep this
                  installation and its recovery key until you have verified the restore at
                  qauth.tech.
                </p>
              </aside>
            )}
            {alternate && v === 0 ? (
              <>
                <h1>Open QAUTH</h1>
                <p>
                  Use qauth.tech for new vaults. This www address keeps separate storage for earlier
                  installations.
                </p>
                <a class="primary wide origin-link" href="https://qauth.tech/" rel="noreferrer">
                  Continue to qauth.tech
                </a>
                <p>
                  Already used cloud sync on www.qauth.tech? Recover here first, then export an
                  encrypted backup.
                </p>
                <button class="link wide" disabled={!supported} onClick={() => go('cloud')}>
                  Recover previous www account
                </button>
              </>
            ) : v === -1 ? (
              <>
                <h1>Vault unavailable</h1>
                <p>Check your browser storage. Existing data has not been changed.</p>
              </>
            ) : old ? (
              <>
                <h1>Upgrade your vault</h1>
                <p>
                  Verify your existing vault once. Then save your recovery key and create a passkey.
                  Your current vault stays in place until setup succeeds. You can also save an
                  encrypted backup for a compatible device.
                </p>
                {hasPasskey() && (
                  <button class="secondary wide" disabled={busy} onClick={() => migrate(null)}>
                    Verify existing passkey
                  </button>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    migrate(e.currentTarget.pass.value)
                  }}
                >
                  <SecretField
                    name="pass"
                    label="Previous master password"
                    autoComplete="current-password"
                  />
                  <button class="primary wide" disabled={busy}>
                    Verify and upgrade
                  </button>
                </form>
              </>
            ) : locked ? (
              <>
                <h1>Welcome back</h1>
                <p>Use your passkey to unlock your codes and passwords on this device.</p>
                {passkeyButton}
                <button
                  class="link wide"
                  disabled={busy || !supported}
                  onClick={() => {
                    go('restore')
                    err('')
                  }}
                >
                  Use recovery key
                </button>
              </>
            ) : (
              <>
                <h1>Create your vault</h1>
                <p>Your codes and passwords stay encrypted on this device. No account required.</p>
                <div class="keypoints">
                  <div>
                    <Icon i={Fingerprint} />
                    <span>
                      Unlock with a passkey<small>Use your device PIN, face or fingerprint.</small>
                    </span>
                  </div>
                  <div>
                    <Icon i={Smartphone} />
                    <span>
                      Works offline
                      <small>Cloud sync is off. You can turn it on later in Settings.</small>
                    </span>
                  </div>
                </div>
                <button
                  class="primary wide"
                  disabled={!supported}
                  onClick={() => prepare(blank(), 'new')}
                >
                  <Icon i={KeyRound} size={19} />
                  Create local vault
                </button>
                <div class="options">
                  <button class="secondary" disabled={!supported} onClick={() => go('receive')}>
                    <Icon i={ScanQrCode} size={17} />
                    Receive a vault
                  </button>
                  <button class="secondary" disabled={!supported} onClick={() => go('restore')}>
                    <Icon i={FileKey2} size={17} />
                    Restore backup
                  </button>
                </div>
                <button
                  class="link wide cloudrestore"
                  disabled={!supported}
                  onClick={() => go('cloud')}
                >
                  <Icon i={CloudDownload} size={17} />
                  Restore cloud account
                </button>
                {location.hostname === 'qauth.tech' && (
                  <details class="origin-help">
                    <summary>Used QAUTH at another address?</summary>
                    <p>
                      Open the original installation, download a fresh backup in Settings, then
                      restore it here. Keep your original vault until you have verified the copy.
                      Cloud recovery depends on the address.
                    </p>
                    <a class="link" href="https://www.qauth.tech/" rel="noreferrer">
                      Open previous www installation
                    </a>
                  </details>
                )}
                <button class="link wide try" onClick={demo}>
                  Try demo accounts
                </button>
              </>
            )}
            {!supported && (
              <p class="danger">
                Open the HTTPS app in a browser with WebAuthn PRF support. The preview requires a
                compatible device for passkey setup.
              </p>
            )}
            <small class="beta">
              Preview · Test accounts only{!v ? ' · Install before setup' : ''}
            </small>
          </>
        )}
        {stage === 'cloud' && (
          <>
            <div class="tag">QAUTH ACCOUNT</div>
            <h2>Restore cloud account</h2>
            <p>
              For existing cloud accounts only. Enter the original account recovery key. This device
              will sign in and decrypt your latest synced vault. Create a passkey to finish linking
              this device.
            </p>
            <form onSubmit={cloudRestore} autoComplete="off">
              <SecretField
                label="Account recovery key"
                name="recovery"
                spellCheck={false}
                autoComplete="off"
              />
              {full && (
                <label class="grantcloud">
                  <input type="checkbox" name="resetLinks" />
                  Remove all previous cloud device links and rotate the encryption key after
                  creating this passkey. Local copies remain.
                </label>
              )}
              <button class="primary wide" disabled={busy}>
                {busy ? 'Restoring…' : 'Restore account'}
              </button>
            </form>
          </>
        )}
        {stage === 'receive' && (
          <Receive close={reset} done={(data) => prepare(data, 'transfer')} />
        )}
        {stage === 'restore' && (
          <>
            <h2>{locked ? 'Recover this vault' : 'Restore a backup'}</h2>
            <p>
              {locked
                ? 'Verify your local recovery key to replace the passkey. Cloud accounts keep their existing recovery key.'
                : 'Select your latest encrypted .qauth file and enter its recovery key. Both stay on this device.'}
            </p>
            <form onSubmit={restore} autoComplete="off">
              {!locked && (
                <label>
                  Encrypted backup
                  <input type="file" name="backup" accept=".qauth,application/octet-stream" />
                </label>
              )}
              <SecretField
                label="Recovery key"
                name="recovery"
                spellCheck={false}
                autoComplete="off"
              />
              <button class="primary wide" disabled={busy}>
                Verify recovery key
              </button>
            </form>
          </>
        )}
        {stage === 'key' && (
          <>
            <div class="tag">STEP 1 OF 3</div>
            <h2>Save your recovery key</h2>
            {pending.reason !== 'new' && (
              <p class="mint">
                {pending.data.codes.length} codes and {pending.data.passwords.length} passwords
                ready. This device will have new keys.
              </p>
            )}
            <p>
              {pending.data.cloud
                ? 'This key unlocks the linked vault on this device. Protect it and your local backups. Keep the original account recovery key for cloud restore.'
                : 'Store this key somewhere private. Anyone with it and your backup can open the vault.'}
            </p>
            <code class="recovery">{pending.code}</code>
            <button
              class="link wide"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(pending.code)
                  copy(true)
                } catch {
                  err('Select and copy the key manually.')
                }
              }}
            >
              {copied ? 'Copied · Clear your clipboard after setup' : 'Copy recovery key'}
            </button>
            <p>
              {pending.data.cloud
                ? 'Keep a separate encrypted backup from Settings.'
                : 'If you lose this device, you need both this key and a recent encrypted backup. Save them separately.'}
            </p>
            <button
              class="primary wide"
              onClick={() => {
                go('confirm')
                err('')
              }}
            >
              I saved my key
            </button>
          </>
        )}
        {stage === 'confirm' && (
          <>
            <div class="tag">STEP 2 OF 3</div>
            <h2>Confirm your key</h2>
            <p>Enter all eight groups to check that you saved the right key.</p>
            <form onSubmit={verify}>
              <SecretField
                name="recovery"
                label="Recovery key"
                autoComplete="off"
                spellCheck={false}
              />
              <button class="primary wide" disabled={busy}>
                Confirm key
              </button>
            </form>
            <button
              class="link wide"
              onClick={() => {
                err('')
                go('key')
              }}
            >
              Show key again
            </button>
          </>
        )}
        {stage === 'passkey' && (
          <>
            <div class="tag">STEP 3 OF 3</div>
            <h2>Set up your passkey</h2>
            <p>
              Create a passkey, then verify it when prompted. Choose the same passkey both times.
              Your provider must support PRF.
            </p>
            {old && (
              <p>
                Completing this upgrade replaces password access on this device. Old backup copies
                are unaffected.
              </p>
            )}
            <button class="primary wide" onClick={finish} disabled={busy || !supported}>
              <Icon i={Fingerprint} />
              {busy ? 'Verifying…' : 'Create passkey'}
            </button>
          </>
        )}
        {stage === 'exported' && (
          <>
            <h2>Move to another device</h2>
            <p>
              Download this encrypted copy. Choose Restore backup on the new device and enter the
              key you just saved. Your previous vault is unchanged.
            </p>
            <button class="primary wide" onClick={() => downloadBackup(pending.backup)}>
              <Icon i={Download} />
              Download backup
            </button>
            <button class="link wide" onClick={reset}>
              Done
            </button>
          </>
        )}
        {stage === 'ready' && (
          <>
            <div class="tag">
              <Icon i={Check} size={16} />
              PASSKEY VERIFIED
            </div>
            <h2>Your vault is ready</h2>
            <p>
              {pending.vault.data.cloud
                ? 'Open your vault to sync with your QAUTH account. Wait for Synced before switching devices. Optional local backups contain encrypted account credentials. Store the file and key separately.'
                : 'Your vault is saved on this device only. After adding or changing entries, download a fresh backup from Settings. Keep it separate from your recovery key.'}
            </p>
            <button class="secondary wide" onClick={() => downloadBackup(pending.vault.record)}>
              <Icon i={Download} />
              Download backup
            </button>
            <button class="primary wide" onClick={() => enter(pending.vault)}>
              Open vault
            </button>
          </>
        )}
        {old && stage === 'passkey' && (
          <button class="secondary wide" onClick={exportForUpgrade} disabled={busy}>
            Save for another device
          </button>
        )}
        {error && (
          <p role="alert" class="danger">
            {error}
          </p>
        )}
        {!['home', 'ready', 'receive', 'exported'].includes(stage) && (
          <button class="link wide" disabled={busy} onClick={reset}>
            Cancel
          </button>
        )}
      </section>
    </main>
  )
}
