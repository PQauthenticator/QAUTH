// Only temporary rows have an expiry. Cloud snapshots are never part of this job.
export const cleanupCron = '*/5 * * * *'
export const hsts = 'max-age=2592000'

const ephemeral = [
  ['qauth_requests', 'expires'],
  ['qauth_transfer', 'expires'],
  ['qauth_challenge', 'expires'],
  ['qauth_limits', 'until_ms'],
]

// Keep each transaction small. A later run can continue after interruption.
export async function cleanExpired(db, cutoff = Date.now()) {
  if (!Number.isSafeInteger(cutoff) || cutoff < 0 || cutoff > Date.now())
    throw Error('Invalid cleanup time')
  const counts = {}
  for (const [table, field] of ephemeral) {
    const query = db.prepare(
      `DELETE FROM ${table} WHERE rowid IN
       (SELECT rowid FROM ${table} WHERE ${field}<=? ORDER BY ${field} LIMIT 250)
       AND ${field}<=?`,
    )
    counts[table] = 0
    for (let batch = 0; batch < 10; batch++) {
      const result = await query.bind(cutoff, cutoff).run()
      const changes = result.meta.changes
      counts[table] += changes
      if (changes < 250) break
    }
  }
  return counts
}

export async function scheduled(event, env) {
  if (event.cron !== cleanupCron) return
  try {
    await cleanExpired(env.DB)
  } catch {
    // Surface failures to the scheduler without disclosing DB errors or row data.
    throw Error('QAUTH scheduled cleanup failed')
  }
}
