import { h } from 'preact'
import { useState, useEffect, useRef } from 'preact/hooks'
import { QrCode, Camera, ImagePlus, RefreshCw, Trash2, ChevronLeft } from 'lucide'
import jsQR from 'jsqr'
import { Sheet, SecretField, Icon } from './ui.jsx'
import { parseAccount, generatePassword } from './vault.js'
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
export function Editor({ password, item, save, close, initialScan }) {
  const [scan, setScan] = useState(initialScan),
    [confirm, ask] = useState(false),
    [error, err] = useState(''),
    [busy, wait] = useState(false)
  const [secret, setSecret] = useState(item?.password || ''),
    [parsed, parsedSet] = useState(null)
  const [issuer, name] = useState(item?.issuer || ''),
    [label, user] = useState(item?.label || '')
  function read(text) {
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
    if (!file) return
    try {
      if (file.size > 10000000) throw Error()
      const img = await createImageBitmap(file)
      const text = readQR(img, img.width, img.height)
      img.close()
      read(text)
    } catch {
      err('Couldn’t read the image. Choose an image up to 10 MB.')
    }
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
      await save(entry)
    } catch (e) {
      err(
        e.userMessage ||
          (password
            ? 'Enter a title.'
            : 'Check the service name and Base32 key, or enter a valid otpauth link.')
      )
    } finally {
      wait(false)
    }
  }
  const toggle = (on) => {
    err('')
    setScan(on)
  }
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
                : 'Enter a setup key or otpauth link.'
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
