import { h, Fragment } from 'preact'
import { useState, useEffect, useRef, useMemo } from 'preact/hooks'
import { QrCode, Camera, ImagePlus, RefreshCw, Trash2, ChevronLeft } from 'lucide'
import { addTransfer, reviewTransfer } from './migration.js'
import jsQR from 'jsqr'
import { Sheet, SecretField, Icon } from './ui.jsx'
import { parseAccount, generatePassword } from './vault.js'
import { organization } from './organize.js'
function readQR(source, w, h) {
  const scale = Math.min(1, 1400 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = w * scale
  canvas.height = h * scale
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return jsQR(pixels.data, pixels.width, pixels.height)?.data
}
export function CameraView({ onRead, error }) {
  const ref = useRef(null)
  useEffect(() => {
    let stream,
      stopped = false,
      timer
    const end = () => stream?.getTracks().forEach((t) => t.stop())
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' } },
        })
        if (stopped) {
          end()
          return
        }
        const v = ref.current
        v.srcObject = stream
        await v.play()
        if (stopped) return
        timer = setInterval(() => {
          if (v.readyState < 2) return
          const text = readQR(v, v.videoWidth, v.videoHeight)
          if (text) {
            clearInterval(timer)
            end()
            onRead(text)
          }
        }, 280)
      } catch {
        if (!stopped) error('Camera unavailable. Upload a QR code image or enter your setup key.')
      }
    })()
    return () => {
      stopped = true
      clearInterval(timer)
      end()
    }
  }, [])
  return <video muted playsInline ref={ref} />
}
export function Editor({
  password,
  item,
  save,
  close,
  initialScan,
  codes,
  importItems,
  cloud,
  categories = [],
  initialCategory = '',
}) {
  const [scan, setScan] = useState(initialScan),
    [confirm, ask] = useState(false),
    [error, err] = useState(''),
    [busy, wait] = useState(false)
  const [secret, setSecret] = useState(item?.password || ''),
    [parsed, parsedSet] = useState(null)
  const [issuer, name] = useState(item?.issuer || ''),
    [label, user] = useState(item?.label || '')
  const [category, setCategory] = useState(item?.category || initialCategory),
    [favorite, setFavorite] = useState(item?.favorite === true)
  const [transfer, setTransfer] = useState(false)
  const [batch, setBatch] = useState(null)
  const review = useMemo(
    () => (batch && batch.parts.size === batch.size ? reviewTransfer(batch, codes) : null),
    [batch, codes],
  )

  function receive(text) {
    setScan(false)
    setTransfer(true)
    try {
      setBatch(addTransfer(batch, text))
      err('')
    } catch (e) {
      err(
        e.message === 'Already scanned'
          ? 'Already scanned. Choose another QR from this export.'
          : e.message === 'Different export'
            ? 'This QR belongs to another export. Continue with the original export or start over.'
            : 'Could not read this export. Use a Google Authenticator transfer QR code.',
      )
    }
  }
  async function importCodes() {
    if (busy || !review?.codes.length) return
    wait(true)
    try {
      await importItems({ codes: review.codes, passwords: [] })
    } catch (e) {
      err(e.userMessage || 'Import failed. No accounts were added.')
    } finally {
      wait(false)
    }
  }
  function read(text) {
    if (transfer || /^otpauth-migration:/i.test(text)) return receive(text)
    setScan(false)
    try {
      if (!/^otpauth:\/\/totp\//i.test(text)) throw Error()
      const acc = parseAccount(text)
      parsedSet(acc)
      name(acc.issuer)
      user(acc.label)
      err('')
    } catch {
      err('This QR code doesn’t contain a valid TOTP account.')
    }
  }
  async function image(e) {
    const file = e.target.files[0]
    if (!file || busy) return
    setScan(false)
    wait(true)
    try {
      if (file.size > 10000000) throw Error()
      const img = await createImageBitmap(file)
      const text = readQR(img, img.width, img.height)
      img.close()
      read(text)
    } catch {
      err('Couldn’t read the image. Choose an image up to 10 MB.')
    }
    wait(false)
    e.target.value = ''
  }
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    wait(true)
    try {
      const info = { issuer: issuer.trim(), label: label.trim() }
      if (!confirm && !info.issuer && (password || item || parsed || !/^otpauth:/i.test(secret)))
        throw Error()
      const entry = confirm
        ? null
        : password
          ? { id: item?.id || crypto.randomUUID(), ...info, password: secret }
          : item || parsed
            ? { ...(item || parsed), ...info }
            : parseAccount(secret, issuer, label)
      if (entry) {
        delete entry.favorite
        delete entry.category
        Object.assign(entry, organization({ category, favorite }, categories))
      }
      await save(entry)
    } catch (e) {
      err(
        e.userMessage ||
          (password
            ? 'Enter a title.'
            : 'Check the service name and Base32 key, or enter a valid otpauth link.'),
      )
    } finally {
      wait(false)
    }
  }
  const toggle = (on) => {
    err('')
    setScan(on)
  }
  if (transfer)
    return (
      <Sheet title={review ? 'Review import' : 'Google Authenticator'} close={close}>
        {review ? (
          <div>
            <p class="mint" role="status">
              {review.codes.length} ready to import
            </p>
            {review.duplicates > 0 && <p>Duplicate keys skipped: {review.duplicates}</p>}
            {review.unsupported > 0 && (
              <p>
                Unsupported entries skipped: {review.unsupported}. Only compatible 30-second
                time-based codes (TOTP) can be imported.
              </p>
            )}
            <ul class="transfer-list">
              {review.codes.map((c) => (
                <li key={c.id}>
                  <strong dir="auto">{c.issuer}</strong>
                  {c.label && <div dir="auto">{c.label}</div>}
                </li>
              ))}
            </ul>
            {review.codes.length > 0 && (
              <>
                <p>
                  Keep the originals until you verify the codes match.{' '}
                  {cloud
                    ? 'Cloud sync is on. Imported accounts will be included in your encrypted backup.'
                    : 'Save a new encrypted backup after importing.'}
                </p>
                <button class="primary wide" disabled={busy} onClick={importCodes}>
                  {busy
                    ? 'Importing…'
                    : review.codes.length === 1
                      ? 'Import 1 account'
                      : 'Import ' + review.codes.length + ' accounts'}
                </button>
              </>
            )}
          </div>
        ) : (
          <div>
            {!batch && !scan && (
              <>
                <p>
                  In Google Authenticator, open <strong>Transfer accounts → Export accounts</strong>
                  . Select the accounts you want to copy.
                </p>
                <p>Scan each QR code here. The codes are read on this device. Never share them.</p>
              </>
            )}
            {batch && (
              <div role="status">
                <p class="mint">
                  {batch.parts.size} of {batch.size} QR codes scanned
                </p>
                <p>
                  Still needed:{' '}
                  {Array.from({ length: batch.size }, (_, i) => i)
                    .filter((i) => !batch.parts.has(i))
                    .map((i) => i + 1)
                    .join(', ')}
                </p>
              </div>
            )}
            {scan ? (
              <>
                <CameraView
                  onRead={receive}
                  error={() => {
                    setScan(false)
                    err('Camera unavailable. Check permissions or choose a QR image.')
                  }}
                />
                <button class="secondary wide" onClick={() => toggle(false)}>
                  Stop camera
                </button>
              </>
            ) : (
              <>
                <button class="primary wide" disabled={busy} onClick={() => toggle(true)}>
                  <Icon i={Camera} />
                  {batch ? 'Scan next QR code' : 'Scan transfer QR'}
                </button>
                <label class="link file">
                  <Icon i={ImagePlus} size={17} />
                  Choose QR image
                  <input
                    type="file"
                    disabled={busy}
                    accept="image/png,image/jpeg,image/webp"
                    onChange={image}
                  />
                </label>
              </>
            )}
          </div>
        )}
        {error && (
          <p role="alert" class="danger">
            {error}
          </p>
        )}
        {!scan && (
          <button
            class="link wide"
            disabled={busy}
            onClick={() => {
              setBatch(null)
              err('')
              setTransfer(false)
            }}
          >
            {batch ? 'Discard import' : 'Back to Add account'}
          </button>
        )}
      </Sheet>
    )
  return (
    <Sheet
      title={
        confirm
          ? 'Delete entry'
          : password
            ? item
              ? 'Edit password'
              : 'Add password'
            : item
              ? 'Edit account'
              : 'Add account'
      }
      close={close}
    >
      <form
        onSubmit={submit}
        autoComplete="off"
        onInvalidCapture={(e) => {
          e.preventDefault()
          err(
            password
              ? 'Enter a title and password.'
              : item || parsed
                ? 'Enter a service name.'
                : 'Enter a setup key or otpauth link.',
          )
        }}
      >
        {confirm ? (
          <p>
            <b>{item.issuer}</b> will be deleted.{' '}
            {password
              ? 'Make sure you have another copy of this password.'
              : 'Keep your recovery codes handy so you can still access your account.'}
          </p>
        ) : scan ? (
          <div>
            <CameraView onRead={read} error={err} />
            <p>Point your camera at the QR code for two-step verification.</p>
            <button class="secondary wide" type="button" onClick={() => toggle(false)}>
              <Icon i={ChevronLeft} />
              Enter manually
            </button>
          </div>
        ) : (
          <div>
            {!password && !item && !parsed && (
              <button type="button" class="secondary wide" onClick={() => toggle(true)}>
                <Icon i={Camera} />
                Scan QR code
              </button>
            )}
            {!password && !item && !parsed && (
              <button
                type="button"
                class="link wide"
                onClick={() => {
                  err('')
                  setTransfer(true)
                }}
              >
                <Icon i={QrCode} size={17} />
                Import from Google Authenticator
              </button>
            )}
            {parsed && (
              <p class="mint">
                QR code scanned · {parsed.algorithm} · {parsed.digits} digits · {parsed.period}s
              </p>
            )}
            <label>
              {password ? 'Title' : 'Service name'}
              <input
                value={issuer}
                onInput={(e) => name(e.target.value)}
                maxLength={100}
                placeholder="e.g. GitHub"
                required={password || !!item || !!parsed}
              />
            </label>
            <label>
              Username or email
              <input
                value={label}
                maxLength={150}
                onInput={(e) => user(e.target.value)}
                placeholder="you@example.com"
              />
            </label>
            <label>
              Category (optional)
              <input
                value={category}
                maxLength={48}
                onInput={(e) => setCategory(e.target.value)}
                placeholder="e.g. Work, Personal, Crypto"
                list="entry-categories"
              />
              <datalist id="entry-categories">
                {categories.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </label>
            <label class="favorite-control">
              <input
                type="checkbox"
                checked={favorite}
                onChange={(e) => setFavorite(e.currentTarget.checked)}
              />
              Add to favorites
            </label>
            {(password || (!item && !parsed)) && (
              <SecretField
                label={password ? 'Password' : 'Setup key or otpauth link'}
                value={secret}
                onInput={(e) => setSecret(e.target.value)}
                placeholder={password ? 'Enter your password' : 'Base32 or otpauth://…'}
                maxLength={2048}
                autoComplete="new-password"
                spellCheck={false}
              />
            )}
            {password ? (
              <button type="button" class="link" onClick={() => setSecret(generatePassword())}>
                <Icon i={RefreshCw} size={16} />
                Generate strong password
              </button>
            ) : (
              <small>
                {(item || parsed)?.algorithm || 'SHA1'} · {(item || parsed)?.digits || 6} digits ·{' '}
                {(item || parsed)?.period || 30} seconds
              </small>
            )}
          </div>
        )}
        {!password && !parsed && !item && !confirm && (
          <label class="link file">
            <Icon i={ImagePlus} size={17} />
            Upload QR code image
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={image} />
          </label>
        )}
        {error && (
          <p role="alert" class="danger">
            {error}
          </p>
        )}
        {!scan && (
          <button class={confirm ? 'red wide' : 'primary wide'} disabled={busy}>
            {confirm ? 'Delete permanently' : 'Save'}
          </button>
        )}
        {item && (
          <button
            type="button"
            class={'link wide ' + (!confirm ? 'danger' : '')}
            onClick={() => ask(!confirm)}
          >
            {!confirm && <Icon i={Trash2} size={17} />}
            {confirm ? 'Cancel' : 'Delete entry'}
          </button>
        )}
      </form>
    </Sheet>
  )
}
