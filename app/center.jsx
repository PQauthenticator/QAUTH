import { h, Fragment } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { ShieldCheck, ChevronDown, ChevronRight, CircleCheck, TriangleAlert, Info } from 'lucide'
import { Icon } from './ui.jsx'
import { downloadBackup } from './secure.js'
import { exportStatus, passwordReview, protection } from './health.js'

function CheckRow({ title, status, warn, neutral, children }) {
  return (
    <div class={'health-row' + (warn ? ' attention' : neutral ? ' neutral' : '')}>
      <Icon i={warn ? TriangleAlert : neutral ? Info : CircleCheck} size={19} />
      <div>
        <strong>{title}</strong>
        <div class="health-value">{status}</div>
        {children}
      </div>
    </div>
  )
}

export function SecurityCenter({ vault, sync, editPassword }) {
  const [open, expand] = useState(false)
  const [revision, refresh] = useState(0)
  const { demo, record, data } = vault
  const { state, cloud } = sync
  const review = useMemo(() => passwordReview(data.passwords), [data.passwords])
  const exported = useMemo(
    () => (demo ? 'unknown' : exportStatus(record)),
    [record, revision, demo]
  )
  useEffect(() => {
    const update = () => refresh((n) => n + 1)
    window.addEventListener('qauth-export', update)
    return () => window.removeEventListener('qauth-export', update)
  }, [])
  const checks = protection(vault, sync, exported)
  const count = checks.attention + review.issues.length
  const summary = count
    ? count + (count === 1 ? ' item to review' : ' items to review')
    : 'No alerts from these checks'
  return (
    <section class="setting security-center">
      <button
        type="button"
        class="center-toggle"
        aria-label="Security Center"
        aria-expanded={open}
        aria-controls="health-details"
        onClick={() => expand(!open)}
      >
        <span class="health-icon">
          <Icon i={ShieldCheck} size={25} />
        </span>
        <span>
          <strong>Security Center</strong>
          <span class={count ? 'attention' : ''}>
            {demo ? 'Demo · ' : ''}
            {summary}
          </span>
        </span>
        <Icon i={open ? ChevronDown : ChevronRight} size={19} />
      </button>
      <div id="health-details" hidden={!open}>
        {open && (
          <>
            <p>
              {demo
                ? 'Demo only. This temporary vault has no saved backup or passkey.'
                : 'These checks run on this device. No passwords are sent for analysis.'}
            </p>
            <div class="health-grid">
              <div>
                <h3>Device protection</h3>
                {!demo && (
                  <>
                    <CheckRow
                      title="Vault encryption"
                      status={checks.encrypted ? 'AES-256-GCM' : 'Could not confirm encryption'}
                      warn={!checks.encrypted}
                    >
                      {!checks.encrypted && (
                        <p>Stop adding entries until you can confirm the vault configuration.</p>
                      )}
                    </CheckRow>
                    <CheckRow
                      title="Passkey unlock"
                      status={checks.passkey ? 'Configured · WebAuthn PRF' : 'No passkey detected'}
                      warn={!checks.passkey}
                    >
                      {!checks.passkey && (
                        <p>
                          Keep your recovery key and encrypted backup before setting up a new
                          passkey.
                        </p>
                      )}
                    </CheckRow>
                  </>
                )}
                <CheckRow
                  title="Post-quantum approvals"
                  status={
                    checks.approvals
                      ? 'ML-DSA-65 and ML-KEM-768 keys present'
                      : 'Device keys unavailable'
                  }
                  warn={!checks.approvals}
                >
                  <p>
                    {checks.approvals
                      ? 'For compatible sign-in requests only. Standard TOTP codes are unchanged.'
                      : 'Check device setup before using approvals.'}
                  </p>
                </CheckRow>
                {!demo && (
                  <>
                    <h3>Backup &amp; recovery</h3>
                    <CheckRow
                      title="Cloud sync"
                      warn={checks.cloudIssue}
                      neutral={!cloud || state.label !== 'Synced'}
                      status={
                        !cloud
                          ? 'Off · Local only'
                          : cloud.dirty && !state.error
                            ? 'Backup pending'
                            : state.label
                      }
                    >
                      {checks.cloudIssue && (
                        <button
                          class="link"
                          onClick={() =>
                            document.querySelector('.cloudcard')?.scrollIntoView({ block: 'start' })
                          }
                        >
                          Review sync settings
                        </button>
                      )}
                    </CheckRow>
                    <CheckRow
                      title="Local backup"
                      warn={checks.backupIssue}
                      neutral
                      status={
                        exported === 'requested'
                          ? 'Download requested for this version'
                          : exported === 'changed'
                            ? 'Vault changed since last export'
                            : 'No export recorded on this device'
                      }
                    >
                      <p>
                        {exported === 'requested'
                          ? 'Check your downloads. QAUTH cannot verify that the file was saved.'
                          : 'Save an encrypted copy off this device.'}{' '}
                        Keep the matching recovery key separate.
                      </p>
                      <button class="link" onClick={() => downloadBackup(vault.record)}>
                        Export encrypted backup
                      </button>
                    </CheckRow>
                  </>
                )}
              </div>
              <div>
                <h3>Password review</h3>
                {!data.passwords.length ? (
                  <p>No saved passwords to check.</p>
                ) : (
                  <>
                    <CheckRow
                      title="Reused passwords"
                      status={review.reused + ' of ' + data.passwords.length + ' entries'}
                      warn={!!review.reused}
                    />
                    <CheckRow
                      title="Short or predictable passwords"
                      status={review.weak + ' of ' + data.passwords.length + ' entries'}
                      warn={!!review.weak}
                    />
                    <p>
                      Checks for exact reuse, fewer than 15 characters and a few simple patterns. No
                      breach database is queried.
                    </p>
                    {review.issues.length > 0 && (
                      <p>
                        Change the password at the service first. Then update the saved copy here.
                      </p>
                    )}
                    {review.issues.map(({ index, issuer, label, reasons }) => (
                      <button
                        class="health-edit"
                        key={data.passwords[index].id}
                        onClick={() => editPassword(data.passwords[index])}
                      >
                        <span>
                          <strong dir="auto">{issuer}</strong>
                          {label && <span dir="auto">{label}</span>}
                          <span class="attention">{reasons.join(' · ')}</span>
                        </span>
                        <Icon i={ChevronRight} size={17} />
                      </button>
                    ))}
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
