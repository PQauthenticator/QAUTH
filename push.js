import { buildPushPayload } from '@block65/webcrypto-web-push'
import { check } from './sdk/shared.js'

export function validateSubscription(s) {
  const url = new URL(s.endpoint)
  const hosts = [
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
    'push.services.mozilla.com',
  ]
  check(
    url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.href === s.endpoint &&
      s.endpoint.length < 2048
  )
  check(
    hosts.includes(url.hostname) ||
      url.hostname.endsWith('.push.apple.com') ||
      url.hostname.endsWith('.notify.windows.com')
  )
  check(/^[a-zA-Z0-9_-]{87}$/.test(s.keys.p256dh) && /^[a-zA-Z0-9_-]{22}$/.test(s.keys.auth))
  return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }
}
export function settings(env) {
  const publicKey = env.VAPID_PUBLIC_KEY,
    privateKey = env.VAPID_PRIVATE_KEY,
    subject = env.VAPID_SUBJECT
  if (!publicKey || !privateKey || !subject) return null
  return { publicKey, privateKey, subject }
}
export async function deliver(subscription, kind, env, transport = fetch) {
  const s = validateSubscription(subscription)
  const payload = await buildPushPayload(
    { data: { kind }, options: { ttl: kind === 'approval' ? 80 : 45, urgency: 'high' } },
    s,
    settings(env)
  )
  const res = await transport(s.endpoint, {
    ...payload,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  return { accepted: res.ok, expired: [404, 410].includes(res.status) }
}
