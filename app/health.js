// Only an opaque vault identifier and ciphertext revision, never vault contents.
const marker = 'qauth.export.v1'
export function noteExport(record) {
  try {
    const { id, iv, passkey } = JSON.parse(record)
    if (!passkey || !id || !iv) return
    localStorage.setItem(marker, JSON.stringify({ id, iv }))
    window.dispatchEvent(new Event('qauth-export'))
  } catch {
    // A blocked storage write must not prevent downloading the backup.
  }
}

export function exportStatus(record) {
  try {
    const last = JSON.parse(localStorage.getItem(marker))
    const { id, iv } = JSON.parse(record)
    if (id && iv && last?.id === id) return last.iv === iv ? 'requested' : 'changed'
  } catch {
    // No reliable download history.
  }
  return 'unknown'
}

export function passwordReview(entries) {
  const counts = new Map()
  for (const { password } of entries) counts.set(password, (counts.get(password) || 0) + 1)
  const issues = []
  let reused = 0,
    weak = 0
  entries.forEach(({ password, issuer, label }, index) => {
    const repeated = counts.get(password) > 1
    const short = Array.from(password).length < 15
    const predictable =
      /^(?:password|qwerty|letmein|admin|123456)[\d!@#$%._-]*$/i.test(password) ||
      new Set(password.trim()).size <= 2
    if (repeated) reused++
    if (short || predictable) weak++
    const reasons = [
      repeated && 'Reused',
      short && 'Under 15 characters',
      predictable && 'Simple pattern',
    ].filter(Boolean)
    if (reasons.length) issues.push({ issuer, label, index, reasons })
  })
  return { reused, weak, issues }
}

export function protection(vault, sync, exported) {
  const { header, key, data, demo } = vault
  const { cloud, state } = sync
  const keys = data.identity
  const approvals = !!(
    keys?.publicKeys?.dsa &&
    keys.publicKeys.kem &&
    keys.privateKeys?.dsa &&
    keys.privateKeys.kem
  )
  const encrypted =
    header?.v === 2 && key?.algorithm?.name === 'AES-GCM' && key.algorithm.length === 256
  const passkey = !!(header?.passkey?.id && header.passkey.cipher)
  const cloudIssue = !!cloud && !!(state.error || state.conflict || cloud.dirty)
  const backupIssue = !demo && exported !== 'requested' && (!cloud || cloudIssue)
  const attention = demo
    ? 0
    : [!encrypted, !passkey, !approvals, cloudIssue, backupIssue].filter(Boolean).length
  return { approvals, encrypted, passkey, cloudIssue, backupIssue, attention }
}
