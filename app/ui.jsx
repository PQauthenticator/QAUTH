import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { Eye, EyeOff, X, Copy, Check, Info, ExternalLink } from 'lucide'
export function Icon({ i, size = 21 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      {i.map(([name, attrs]) => h(name, attrs))}
    </svg>
  )
}
export function AboutLink({ desktop = false, home = false }) {
  if (location.protocol === 'file:') return null
  const about = (
    <a
      href="about.html"
      aria-label="About QAUTH"
      class="about-link"
    >
      <Icon i={Info} size={17} />
      <span>
        About<span class="about-name"> QAUTH</span>
      </span>
    </a>
  )
  if (!home) return about
  return (
    <div role="navigation" aria-label="Project" class={'project-links' + (desktop ? ' desktop-about' : '')}>
      {about}
      <a
        href="https://github.com/PQauthenticator/QAUTH"
        class="about-link"
        target="_blank"
        rel="noopener noreferrer"
      >
        GitHub
        <Icon i={ExternalLink} size={15} />
      </a>
    </div>
  )
}
export const Brand = () => (
  <div class="brand">
    <img src="mark.svg" alt="" width="32" />
    QAUTH
  </div>
)
export const Button = ({ i, title, onClick, cls = '', ...props }) => (
  <button
    type="button"
    class={'icon ' + cls}
    aria-label={title}
    title={title}
    onClick={onClick}
    {...props}
  >
    <Icon i={i} />
  </button>
)
export const SecretField = ({ label, ...props }) => {
  const [visible, show] = useState(false)
  return (
    <label>
      {label}
      <div class="field">
        <input required type={visible ? 'text' : 'password'} {...props} />
        <Button
          title={visible ? 'Hide' : 'Show'}
          i={visible ? EyeOff : Eye}
          onClick={() => show(!visible)}
        />
      </div>
    </label>
  )
}
export function CopyButton({ value, title = 'Copy', notify }) {
  const [done, set] = useState(false)
  return (
    <Button
      i={done ? Check : Copy}
      title={title}
      cls={done ? 'mint' : ''}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          set(true)
          setTimeout(() => set(false), 1600)
          notify('Copied')
        } catch {
          notify('Clipboard access denied')
        }
      }}
    />
  )
}
export function Sheet({ title, close, children }) {
  useEffect(() => {
    const fn = (e) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', fn)
    return () => document.removeEventListener('keydown', fn)
  }, [])
  return (
    <div
      class="shade"
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section class="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div class="row">
          <h2>{title}</h2>
          <Button i={X} title="Close" onClick={close} />
        </div>
        {children}
      </section>
    </div>
  )
}
export function useTime() {
  const [now, set] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 400)
    return () => clearInterval(id)
  }, [])
  return now
}
