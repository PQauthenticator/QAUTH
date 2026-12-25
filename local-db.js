import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
export function openDB(location = ':memory:') {
  const sql = new DatabaseSync(location)
  sql.exec(readFileSync(new URL('./drizzle/0000_approvals.sql', import.meta.url), 'utf8'))
  if (!sql.prepare("SELECT 1 FROM sqlite_master WHERE name='qauth_transfer'").get())
    sql.exec(readFileSync(new URL('./drizzle/0001_transfer.sql', import.meta.url), 'utf8'))
  if (!sql.prepare("SELECT 1 FROM sqlite_master WHERE name='qauth_cloud'").get())
    sql.exec(readFileSync(new URL('./drizzle/0002_cloud.sql', import.meta.url), 'utf8'))
  return {
    prepare(query) {
      const stmt = sql.prepare(query)
      return {
        bind(...args) {
          return {
            first: () => stmt.get(...args),
            run: () => ({ meta: stmt.run(...args) }),
          }
        },
      }
    },
    close() {
      sql.close()
    },
  }
}
