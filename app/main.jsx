import { CloudBadge, useCloud } from './cloud.jsx'
import { token } from '../sdk/shared.js'
import { h, render, Fragment } from 'preact'
import { useEffect, useState, useRef, useMemo } from 'preact/hooks'
import {
  ScanQrCode,
  Copy,
  LockKeyhole,
  Plus,
  ShieldCheck,
  KeyRound,
  ArrowRight,
  Ellipsis,
  Search,
  Mail,
  Cloud,
  Diamond,
  Wallet,
  Smartphone,
  Check,
  Timer,
  Eye,
  EyeOff,
  Globe,
  CodeXml,
  ShieldEllipsis,
  ChevronRight,
  X,
  FileKey2,
  Star,
} from 'lucide'
import { AboutLink, Brand, Icon, Button, SecretField, CopyButton, useTime } from './ui.jsx'
import { storageKey, codeAt, parseAccount } from './vault.js'
import { Secret } from 'otpauth'
import { DesktopDemo, Approvals } from './approvals.jsx'
import { Editor } from './editor.jsx'
import { Install, Settings } from './mobile.jsx'
import { Welcome } from './welcome.jsx'
import { saveSecure } from './secure.js'
import { categoryList, categoryName, organizedEntries } from './organize.js'
import { Settings2, Fingerprint } from 'lucide'
const sections = [
  ['Codes', Timer],
  ['Approvals', ShieldCheck],
  ['Passwords', KeyRound],
  ['Settings', Settings2],
]
const demoAccounts = [
  ['GitHub', CodeXml],
  ['Google', Mail],
  ['Cloudflare', Cloud],
  ['Phantom', Wallet],
]
function Entry({ item, password, notify, edit, toggleFavorite, busy }) {
  const [reveal, set] = useState(false)
  const time = useTime(),
    period = item.period || 30
  const remaining = period - (Math.floor(time / 1000) % period)
  const value = useMemo(
    () => (password ? item.password : codeAt(item, time)),
    [item, password, Math.floor(time / 1000 / period)],
  )
  const logo = demoAccounts.find((a) => a[0] === item.issuer)?.[1] || (password ? KeyRound : Globe)
  const colour = demoAccounts.findIndex((a) => a[0] === item.issuer) + 1
  useEffect(() => {
    if (reveal) {
      const id = setTimeout(() => set(false), 12000)
      return () => clearTimeout(id)
    }
  }, [reveal])
  return (
    <article>
      <div class="identity">
        <div class={'tile col' + colour}>
          <Icon i={logo} size={23} />
        </div>
        <div>
          <strong>{item.issuer}</strong>
          <small>{item.label || 'Personal'}</small>
          {categoryName(item.category) && (
            <small class="entry-category" dir="auto">
              {categoryName(item.category)}
            </small>
          )}
        </div>
        <Button
          title={item.favorite === true ? 'Remove from favorites' : 'Add to favorites'}
          i={Star}
          cls={'favorite-star' + (item.favorite === true ? ' starred' : '')}
          aria-pressed={item.favorite === true}
          disabled={busy}
          onClick={toggleFavorite}
        />
        <Button title="Edit" i={Ellipsis} onClick={edit} />
      </div>
      <div class="row code">
        <div class={password ? 'pass' : 'digits'}>
          {password
            ? reveal
              ? value
              : '••••••••••••'
            : value.slice(0, value.length / 2) + ' ' + value.slice(value.length / 2)}
        </div>
        {password ? (
          <Button
            title={reveal ? 'Hide password' : 'Show password'}
            i={reveal ? EyeOff : Eye}
            onClick={() => set(!reveal)}
          />
        ) : (
          <div
            class={'ring ' + (remaining <= 5 ? 'late' : '')}
            aria-label={remaining + (remaining === 1 ? ' second' : ' seconds')}
          >
            <svg viewBox="0 0 34 34">
              <circle cx="17" cy="17" r="15" />
              <circle
                cx="17"
                cy="17"
                r="15"
                pathLength="100"
                stroke-dasharray={(100 * remaining) / period + ' 100'}
              />
            </svg>
            {remaining}
          </div>
        )}
        <CopyButton
          value={value}
          title={password ? 'Copy password' : 'Copy code'}
          notify={notify}
        />
      </div>
    </article>
  )
}
function Dashboard({ vault, exit, notify }) {
  const [tab, select] = useState(
      location.hash === '#approvals' ? 1 : location.hash === '#passwords' ? 2 : 0,
    ),
    [query, search] = useState(''),
    [editor, edit] = useState(null),
    [filter, setFilter] = useState('all'),
    [category, setCategory] = useState(''),
    [organizing, setOrganizing] = useState(false)
  const [data, set] = useState(vault.data)
  const active = useRef(true)
  const organizingRef = useRef(false)
  const sync = useCloud(vault, data, commit, !!editor || organizing)
  useEffect(() => {
    const route = () => {
      if (location.hash === '#approvals') {
        select(1)
        edit(null)
        search('')
        setFilter('all')
        setCategory('')
      }
    }
    const message = (e) => {
      if (e.data?.kind === 'approval') {
        location.hash = 'approvals'
        route()
      }
    }
    window.addEventListener('hashchange', route)
    navigator.serviceWorker?.addEventListener('message', message)
    return () => {
      window.removeEventListener('hashchange', route)
      navigator.serviceWorker?.removeEventListener('message', message)
    }
  }, [])
  const password = tab === 2,
    key = password ? 'passwords' : 'codes',
    list = data[key]
  const categories = categoryList(list)
  const allCategories = categoryList([...data.codes, ...data.passwords])
  const hits = organizedEntries(list, query, filter, category)
  function clearFilters() {
    search('')
    setFilter('all')
    setCategory('')
  }
  useEffect(() => {
    let last = Date.now(),
      hidden = 0
    function lock() {
      active.current = false
      exit()
    }
    const tick = () => {
      if (Date.now() - last >= 120000 || (hidden && Date.now() - hidden >= 30000)) lock()
    }
    const touch = () => {
      tick()
      last = Date.now()
    }
    const visibility = () => {
      tick()
      hidden = document.hidden ? Date.now() : 0
    }
    const storage = (e) => {
      if (!vault.demo && (!e.key || e.key === storageKey)) lock()
    }
    const events = {
      keydown: touch,
      pointerdown: touch,
      visibilitychange: visibility,
      pagehide: lock,
      storage,
    }
    for (const k in events) window.addEventListener(k, events[k])
    const timer = setInterval(tick, 1000)
    return () => {
      active.current = false
      clearInterval(timer)
      for (const k in events) window.removeEventListener(k, events[k])
    }
  }, [])
  async function save(entry) {
    const item = editor.item
    const next = {
      ...data,
      [key]: item
        ? entry
          ? list.map((x) => (x.id === item.id ? entry : x))
          : list.filter((x) => x.id !== item.id)
        : [entry, ...list],
    }
    if (!password && entry && list.some((x) => x.secret === entry.secret && x.id !== entry.id))
      throw { userMessage: 'This key is already saved.' }
    await persist(next, entry ? 'Saved' : 'Entry deleted')
  }
  async function importItems(items) {
    await persist(
      {
        ...data,
        codes: [...items.codes, ...data.codes],
        passwords: [...items.passwords, ...data.passwords],
      },
      'Import complete',
    )
  }
  async function commit(next, expected) {
    const original = vault.record
    if (!active.current || expected !== vault.data) throw Error('STALE')
    if (!vault.demo) {
      try {
        const record = await saveSecure({ ...vault, data: next })
        if (!active.current || original !== vault.record || expected !== vault.data)
          throw Error('STALE')
        if (localStorage.getItem(storageKey) !== vault.record) {
          exit()
          throw Error('STALE')
        }
        localStorage.setItem(storageKey, record)
        vault.record = record
      } catch {
        throw {
          userMessage: 'Couldn’t save to this device. Check your available storage.',
        }
      }
    }
    vault.data = next
    set(next)
  }
  async function persist(next, success) {
    const latest = vault.data
    // A background acknowledgement may update the cloud metadata while editing.
    if (data.codes !== latest.codes || data.passwords !== latest.passwords)
      throw { userMessage: 'The vault changed. Reopen this entry.' }
    if (latest.cloud) next.cloud = { ...latest.cloud, dirty: token() }
    await commit(next, latest)
    search('')
    edit(null)
    notify(success)
  }
  async function toggleFavorite(item) {
    if (organizingRef.current || editor) return
    organizingRef.current = true
    setOrganizing(true)
    try {
      const latest = vault.data
      if (latest[key] !== list) throw Error('STALE')
      const next = {
        ...latest,
        [key]: list.map((x) => {
          if (x.id !== item.id) return x
          const entry = { ...x }
          if (entry.favorite === true) delete entry.favorite
          else entry.favorite = true
          return entry
        }),
      }
      if (latest.cloud) next.cloud = { ...latest.cloud, dirty: token() }
      await commit(next, latest)
      if (active.current)
        notify(item.favorite === true ? 'Removed from favorites' : 'Added to favorites')
    } catch (e) {
      if (active.current) notify(e.userMessage || 'Vault changed. Try again.')
    } finally {
      organizingRef.current = false
      if (active.current) setOrganizing(false)
    }
  }
  const add = password ? 'Add password' : 'Add account'
  const nav = (
    <nav>
      {sections.map(([label, i], n) => (
        <button
          class={n === tab ? 'selected' : ''}
          onClick={() => {
            select(n)
            if (location.hash && location.protocol !== 'file:')
              history.replaceState(null, '', location.pathname)
            clearFilters()
          }}
        >
          <Icon i={i} />
          {label}
        </button>
      ))}
    </nav>
  )
  return (
    <div class="shell">
      <header>
        <Brand />
        {nav}
        <div class="lock">
          <button class="secondary" onClick={exit}>
            <Icon i={vault.demo ? X : LockKeyhole} size={18} />
            {vault.demo ? 'Exit demo' : 'Lock'}
          </button>
          <AboutLink />
        </div>
      </header>
      <main class="content">
        {vault.demo && (
          <div class="notice">
            <i />
            Demo mode · Changes won’t be saved
          </div>
        )}
        {location.hostname === 'www.qauth.tech' && !vault.demo && (
          <aside class="local-warning" role="note">
            <strong>Previous www installation</strong>
            <p>
              Download an encrypted backup in Settings. Restore at qauth.tech before retiring this
              copy. Keep the new recovery key and enable sync there if needed.
            </p>
            <button class="link" onClick={() => select(3)}>
              Backup settings
            </button>
            {' / '}
            <a class="link" href="https://qauth.tech/" rel="noreferrer" target="_blank">
              Open qauth.tech
            </a>
          </aside>
        )}
        {!vault.demo && <CloudBadge sync={sync} show={() => select(3)} />}
        <div class="row heading">
          <h1>{['Verification codes', 'Sign-in approvals', 'Password vault', 'Settings'][tab]}</h1>
          {(tab === 0 || tab === 2) && (
            <div class="buttons">
              {!password && (
                <Button
                  cls="secondary"
                  title="Scan QR code"
                  i={ScanQrCode}
                  onClick={() => edit({ scan: true })}
                />
              )}
              <button class="primary" aria-label={add} onClick={() => edit({})}>
                <Icon i={Plus} />
                <span>{add}</span>
              </button>
            </div>
          )}
        </div>
        {tab === 3 ? (
          <Settings
            vault={vault}
            save={importItems}
            sync={sync}
            editPassword={(item) => {
              select(2)
              clearFilters()
              edit({ item })
            }}
          />
        ) : tab === 1 ? (
          <Approvals identity={data.identity} demo={!!vault.demo} />
        ) : (
          <>
            {list.length > 0 && (
              <div class="field search">
                <Icon i={Search} size={19} />
                <input
                  type="search"
                  aria-label="Search"
                  placeholder={password ? 'Search passwords' : 'Search accounts'}
                  value={query}
                  onInput={(e) => search(e.target.value)}
                />
              </div>
            )}
            {list.length > 0 && (
              <div class="organize-bar" role="group" aria-label="Filter entries">
                <div class="organize-tabs">
                  <button
                    type="button"
                    aria-pressed={filter === 'all'}
                    onClick={() => setFilter('all')}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    aria-pressed={filter === 'favorites'}
                    onClick={() => setFilter('favorites')}
                  >
                    <Icon i={Star} size={16} /> Favorites
                  </button>
                </div>
                <select
                  aria-label="Filter by category"
                  value={
                    filter === 'category'
                      ? 'c:' + category
                      : filter === 'uncategorized'
                        ? 'uncategorized'
                        : ''
                  }
                  onChange={(e) => {
                    const value = e.currentTarget.value
                    setCategory(value.startsWith('c:') ? value.slice(2) : '')
                    setFilter(
                      value.startsWith('c:')
                        ? 'category'
                        : value === 'uncategorized'
                          ? 'uncategorized'
                          : 'all',
                    )
                  }}
                >
                  <option value="">All categories</option>
                  <option value="uncategorized">Uncategorized</option>
                  {category && !categories.includes(category) && filter === 'category' && (
                    <option value={'c:' + category}>{category}</option>
                  )}
                  {categories.map((c) => (
                    <option key={c} value={'c:' + c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {hits.length ? (
              <div class="grid">
                {hits.map((item) => (
                  <Entry
                    key={item.id}
                    item={item}
                    password={password}
                    notify={notify}
                    edit={() => edit({ item })}
                    busy={organizing}
                    toggleFavorite={() => toggleFavorite(item)}
                  />
                ))}
              </div>
            ) : (
              <section class="panel center">
                <div class="emblem">
                  <Icon i={list.length ? Search : password ? KeyRound : ScanQrCode} size={32} />
                </div>
                <h2>
                  {list.length
                    ? 'No results found'
                    : password
                      ? 'Save your first password'
                      : 'Add your first account'}
                </h2>
                <p>
                  {list.length
                    ? 'Try another search or change your filters.'
                    : password
                      ? 'Store your login details in the encrypted vault on this device.'
                      : 'Scan the QR code from your service or enter the setup key for two-step verification.'}
                </p>
                <button
                  class="secondary wide"
                  onClick={() => (list.length ? clearFilters() : edit({ scan: !password }))}
                >
                  {list.length ? 'Clear filters' : password ? 'New password' : 'Scan QR code'}
                </button>
              </section>
            )}
            {list.length > 0 && (
              <div class="bottom">
                <Icon i={LockKeyhole} size={14} />
                {vault.demo ? 'Temporary demo vault' : 'Encrypted on this device'} · {list.length}{' '}
                {list.length === 1 ? 'entry' : 'entries'}
              </div>
            )}
          </>
        )}
      </main>
      {editor && (
        <Editor
          password={password}
          item={editor.item}
          codes={data.codes}
          categories={allCategories}
          initialCategory={filter === 'category' ? category : ''}
          importItems={importItems}
          cloud={!!data.cloud}
          initialScan={editor.scan}
          close={() => edit(null)}
          save={save}
        />
      )}
    </div>
  )
}
import { Playground } from './playground.jsx'
function App() {
  const [vault, enter] = useState(null),
    [message, set] = useState('')
  const timeout = useRef()
  function notify(m) {
    clearTimeout(timeout.current)
    set(m)
    timeout.current = setTimeout(() => set(''), 1900)
  }
  if (location.pathname === '/developers') return <Playground />
  if (location.pathname === '/demo') return <DesktopDemo />
  return (
    <>
      {vault ? (
        <Dashboard
          vault={vault}
          exit={() => {
            enter(null)
            set('')
          }}
          notify={notify}
        />
      ) : (
        <Welcome enter={enter} accounts={demoAccounts} />
      )}
      {message && (
        <div role="status" class="toast">
          {message}
        </div>
      )}
    </>
  )
}
render(<App />, document.querySelector('#app'))
if (navigator.serviceWorker)
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.kind === 'approval') location.hash = 'approvals'
  })
if (
  'serviceWorker' in navigator &&
  ['https:', 'http:'].includes(location.protocol) &&
  !window.Capacitor?.isNativePlatform?.()
)
  navigator.serviceWorker.register('/sw.js').catch(() => {})
