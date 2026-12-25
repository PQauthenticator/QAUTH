import { h, Fragment } from 'preact'
import { useState, useRef, useEffect } from 'preact/hooks'
import { Cloud, CloudCheck, CloudOff, RefreshCw, Smartphone, TriangleAlert, Download } from 'lucide'
import { Icon, SecretField, Sheet } from './ui.jsx'
import { reconcile, request, linkFor } from './sync.js'
import { enableProtected, manage, restoreProtected } from './members.js'
import { downloadBackup, recover } from './secure.js'
import { authenticate } from './access.js'
import { token } from '../sdk/shared.js'

export function useCloud(vault, data, commit, editing) {
  const [state, status] = useState({ label: 'Checking sync' }),
    [cycle, tick] = useState(0)
  const acknowledged = useRef(null),
    running = useRef(false),
    pause = useRef(false),
    mounted = useRef(true)
  pause.current = editing
  const cloud = data.cloud
  const retry = () => tick((i) => i + 1)
  useEffect(
    () => () => {
      mounted.current = false
    },
    [],
  )
  useEffect(() => {
    if (!cloud || editing || state.conflict) return
    let stop = false
    async function sync() {
      if (stop || running.current || document.hidden || pause.current || data !== vault.data) return
      if (!navigator.onLine) {
        status({ label: 'Offline', error: true })
        return
      }
      running.current = true
      status({ label: 'Syncing…', busy: true })
      try {
        const result = await reconcile(data)
        if (stop || pause.current || data !== vault.data) return
        if (result.conflict) {
          status({ label: 'Review changes', conflict: result.conflict, error: true })
          return
        }
        if (!result.current) {
          acknowledged.current = result.cloud
          await commit({ ...data, ...result.entries, cloud: result.cloud }, data)
        }
        if (mounted.current) status({ label: 'Synced' })
      } catch (e) {
        if (!stop)
          status({
            error: true,
            label:
              e.message === 'REVOKED'
                ? 'Device access removed'
                : e.message === 'SIZE'
                  ? 'Over backup limit'
                  : e.message === 'MISSING'
                    ? 'Cloud copy missing'
                    : 'Sync paused',
          })
      } finally {
        running.current = false
        if (stop && mounted.current) retry()
      }
    }
    // A successful save already verified this specific revision. Keep manual refresh and polling active.
    const timer =
      cloud === acknowledged.current ? undefined : setTimeout(sync, cloud.dirty ? 200 : 400)
    acknowledged.current = null
    const interval = setInterval(sync, 45000)
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      stop = true
      clearTimeout(timer)
      clearInterval(interval)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [cloud, cycle, editing, !!state.conflict])
  async function apply(next) {
    await commit(next, data)
    status({ label: 'Checking sync' })
    retry()
  }
  return { state, retry, apply, cloud }
}
export function CloudBadge({ sync, show }) {
  const { cloud, state } = sync
  if (!cloud)
    return (
      <button class="cloudbadge" onClick={show}>
        <Icon i={Smartphone} size={16} />
        On this device only
      </button>
    )
  return (
    <button class={'cloudbadge ' + (state.error ? 'warn' : '')} onClick={show}>
      <Icon
        i={state.error ? CloudOff : state.busy || cloud.dirty ? RefreshCw : CloudCheck}
        size={16}
      />
      {cloud.dirty && !state.error && !state.busy ? 'Backup pending' : state.label}
    </button>
  )
}
export function CloudSettings({ sync, vault }) {
  const { cloud, state, apply, retry } = sync
  const [modal, show] = useState(''),
    [selected, choose] = useState(null),
    [busy, wait] = useState(false),
    [error, err] = useState('')
  const data = vault.data,
    remote = state.conflict
  function dialog(key) {
    err('')
    choose(null)
    show(key)
  }
  async function perform(task) {
    if (busy) return
    wait(true)
    err('')
    try {
      await task()
      show('')
    } catch (e) {
      err(
        e.message === 'FULL'
          ? 'Remove a device before linking another.'
          : 'Could not complete this change. Check your account key, passkey and connection. Sync before retrying.',
      )
    } finally {
      wait(false)
    }
  }
  function enable(e) {
    e.preventDefault()
    const code = e.currentTarget.recovery.value
    perform(async () => {
      const v = await authenticate(vault.record)
      await recover(v.record, code)
      const next = await enableProtected(code, data)
      await apply({ ...data, cloud: next })
    })
  }
  function confirmAction(e) {
    e.preventDefault()
    const code = e.currentTarget.admin.value
    const { action, target } = selected
    perform(async () => {
      await authenticate(vault.record)
      if (action === 'rejoin') {
        if ((await linkFor(code)).id !== cloud.id) throw Error()
        const restored = await restoreProtected(code)
        if (restored.cloud.id !== cloud.id || restored.cloud.v !== 2) throw Error()
        await apply({ ...data, ...restored })
        return
      }
      const next =
        action === 'upgrade'
          ? { cloud: await enableProtected(code, data) }
          : await manage(code, data, action, target)
      await apply({ ...data, cloud: next.cloud })
    })
  }
  function resolve(local) {
    perform(async () => {
      await authenticate(vault.record)
      await apply(
        local
          ? { ...data, cloud: { ...remote.cloud, dirty: token() } }
          : { ...data, ...remote.entries, cloud: remote.cloud },
      )
    })
  }
  return (
    <section class="setting cloudcard">
      <h2>
        <Icon i={Cloud} />
        {cloud ? 'QAUTH account' : 'Cloud backup & sync'}
      </h2>
      {!cloud ? (
        <>
          <p>
            Cloud sync automatically backs up your encrypted codes and passwords and keeps linked
            devices up to date while your vault is unlocked.
          </p>
          <aside class="local-warning" role="note" aria-labelledby="sync-off">
            <h3 id="sync-off">
              <Icon i={TriangleAlert} size={18} />
              Cloud sync is off
            </h3>
            <p>
              If you lose this device or clear its data, you’ll need both your{' '}
              <strong>latest encrypted .qauth backup</strong> and its{' '}
              <strong>matching recovery key</strong> to restore your vault.
            </p>
            <p>
              Download a new backup after each change. Store it off this device, separate from the
              key.
            </p>
            <button type="button" class="link" onClick={() => downloadBackup(vault.record)}>
              <Icon i={Download} size={16} />
              Download local backup
            </button>
          </aside>
          {location.hostname !== 'www.qauth.tech' && (
            <button class="secondary" onClick={() => dialog('enable')}>
              Enable cloud sync
            </button>
          )}
        </>
      ) : (
        <>
          <span class="tag">ML-DSA-65 · AES-256-GCM</span>
          <p class="syncstatus">
            {state.error || state.busy ? state.label : cloud.dirty ? 'Backup pending' : state.label}{' '}
            {cloud.rev > 0 && (
              <small>
                Version {cloud.rev} ·{' '}
                {new Date(cloud.updated).toLocaleString('en', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </small>
            )}
          </p>
          <small>Account {cloud.id.slice(0, 12)}…</small>
          {cloud.v === 2 ? (
            <small>This device / {cloud.device.slice(0, 10)}</small>
          ) : (
            <p class="danger">
              Shared access is still active. Upgrade in Manage cloud account to protect individual
              devices.
            </p>
          )}
          {remote ? (
            <>
              <p>
                Both copies changed. Sync is paused. Save a backup before choosing which version to
                keep on all devices.
              </p>
              <button class="secondary" onClick={() => dialog('resolve')}>
                Compare versions
              </button>
            </>
          ) : (
            <>
              <p>
                {state.label === 'Over backup limit'
                  ? 'This preview supports up to about 510 KB of entries. Save a local backup.'
                  : state.label === 'Cloud copy missing'
                    ? 'No cloud backup found. Disconnect to keep a local vault.'
                    : state.label === 'Device access removed'
                      ? 'This device no longer syncs. Local copies remain. Disconnect to use this vault locally.'
                      : state.error
                        ? 'Stored locally. Keep the vault open while online to retry.'
                        : 'Cloud sync backs up encrypted changes across linked devices while your vault is unlocked. Use the original account recovery key to restore on another device.'}
              </p>
              <button class="secondary" disabled={state.busy} onClick={retry}>
                <Icon i={RefreshCw} size={16} />
                Sync now
              </button>
            </>
          )}
          <button class="link wide" disabled={state.busy} onClick={() => dialog('manage')}>
            Manage cloud account
          </button>
        </>
      )}
      {modal && (
        <Sheet
          title={
            modal === 'enable'
              ? 'Enable cloud sync'
              : modal === 'resolve'
                ? 'Compare versions'
                : 'Manage cloud account'
          }
          close={() => !busy && dialog('')}
        >
          {selected ? (
            <form onSubmit={confirmAction} autoComplete="off">
              <strong>{selected.title}</strong>
              <p>
                {selected.action === 'rejoin'
                  ? 'This replaces local entries with the latest cloud copy. Download a backup before continuing. Only rejoin an account you upgraded on another device.'
                  : selected.action === 'revoke'
                    ? 'Future changes use a new encryption key. Local copies remain on the removed device. Anyone holding the account recovery key can enroll again.'
                    : selected.action === 'upgrade'
                      ? 'This replaces shared access. Other installations keep their local data but must rejoin with the original recovery key. Sync all changes and save an encrypted backup first.'
                      : selected.action === 'remove'
                        ? 'This permanently removes the current cloud backup. Local copies remain.'
                        : 'This replaces the cloud encryption key for all currently linked devices. The recovery key stays the same.'}
              </p>
              <SecretField
                label="Original account recovery key"
                name="admin"
                autoComplete="off"
                spellCheck={false}
              />
              <button class="primary wide" disabled={busy}>
                Confirm change
              </button>
              <button class="link wide" type="button" disabled={busy} onClick={() => choose(null)}>
                Cancel
              </button>
            </form>
          ) : modal === 'enable' ? (
            <>
              <p>
                QAUTH will create a cloud account and automatically upload an encrypted copy of your
                codes and passwords. Anyone with your current recovery key can restore this account.
              </p>
              <form onSubmit={enable}>
                <SecretField
                  name="recovery"
                  label="Current recovery key"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button class="primary wide" disabled={busy}>
                  Verify and enable
                </button>
              </form>
              <button class="link wide" disabled={busy} onClick={() => dialog('')}>
                Keep vault local
              </button>
            </>
          ) : modal === 'resolve' && remote ? (
            <>
              <p>
                This device has {data.codes.length} codes and {data.passwords.length} passwords.
                Cloud version {remote.cloud.rev} has {remote.entries.codes.length} codes and{' '}
                {remote.entries.passwords.length} passwords.
              </p>
              <p>
                The version you choose will replace the other copy. There is no automatic merge.
              </p>
              <button class="secondary wide" onClick={() => downloadBackup(vault.record)}>
                Save local backup
              </button>
              <button class="primary wide" disabled={busy} onClick={() => resolve(false)}>
                Use cloud version
              </button>
              <button class="secondary wide" disabled={busy} onClick={() => resolve(true)}>
                Use this device’s version
              </button>
            </>
          ) : (
            <>
              {cloud?.v === 2 ? (
                <>
                  <h3>Linked devices</h3>
                  <p>
                    Match each ID in Settings. Remove access if a device is lost. Previously
                    downloaded data stays on that device.
                  </p>
                  {cloud.devices.map((m) => (
                    <div key={m.id} class="member-row">
                      <div>
                        <strong>{m.id.slice(0, 10)}</strong>
                        <small>Added {new Date(m.added).toLocaleString('en')}</small>
                      </div>
                      {cloud.device === m.id ? (
                        <span class="mint">This device</span>
                      ) : (
                        <button
                          class="link"
                          disabled={busy || state.busy || !!cloud.dirty || !!remote}
                          onClick={() =>
                            choose({
                              action: 'revoke',
                              target: m.id,
                              title: 'Remove device ' + m.id.slice(0, 10) + '?',
                            })
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    class="secondary wide"
                    disabled={busy || state.busy || !!cloud.dirty || !!remote}
                    onClick={() => choose({ action: 'rotate', title: 'Rotate encryption key?' })}
                  >
                    Rotate encryption key
                  </button>
                </>
              ) : (
                <button
                  class="secondary wide"
                  disabled={busy || state.busy || !!cloud?.dirty || !!remote}
                  onClick={() => choose({ action: 'upgrade', title: 'Upgrade device protection?' })}
                >
                  Upgrade device protection
                </button>
              )}
              {cloud?.v !== 2 && state.label === 'Cloud copy missing' && (
                <button
                  class="secondary wide"
                  disabled={busy}
                  onClick={() =>
                    choose({ action: 'rejoin', title: 'Replace local entries and rejoin?' })
                  }
                >
                  Rejoin upgraded account
                </button>
              )}
              <p>
                Disconnect to keep this device local. Other devices and the current cloud backup
                stay connected. Earlier encrypted backup files may still contain account
                credentials.
              </p>
              <button
                class="secondary wide"
                disabled={busy}
                onClick={() =>
                  perform(async () => {
                    await authenticate(vault.record)
                    await apply({ ...data, cloud: undefined })
                  })
                }
              >
                Disconnect this device
              </button>
              {cloud?.rev > 0 && (
                <>
                  <p>
                    Deleting the cloud backup stops sync for all devices. Local copies will remain.
                    This action cannot be undone.
                  </p>
                  <button
                    class="red wide"
                    disabled={busy || !!remote || !!cloud.dirty}
                    onClick={() =>
                      cloud.v === 2
                        ? choose({ action: 'remove', title: 'Delete cloud backup?' })
                        : perform(async () => {
                            await authenticate(vault.record)
                            const r = await request(cloud, 'remove')
                            if (!r.removed) throw Error()
                            await apply({ ...data, cloud: undefined })
                          })
                    }
                  >
                    Delete cloud backup
                  </button>
                </>
              )}
            </>
          )}
          {error && (
            <p role="alert" class="danger">
              {error}
            </p>
          )}
        </Sheet>
      )}
    </section>
  )
}
