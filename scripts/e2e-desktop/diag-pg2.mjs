import path from 'node:path'
import fs from 'node:fs'
const APP_ROOT = path.resolve('.', 'desktop', 'runtime')
const PG_DIR = path.resolve('.', '.finance-test', 'clinique', 'pg')
const m = await import(
  'file:///' + path.join(APP_ROOT, 'node_modules', 'embedded-postgres', 'dist', 'index.js').replace(/\\/g, '/')
)
const EP = m.default
const pg = new EP({
  databaseDir: PG_DIR,
  user: 'sahed',
  password: 'sahed_local_pw',
  port: 54341,
  persistent: true,
  onLog: (l) => console.log('[pglog]', String(l).slice(0, 500)),
  onError: (e) => console.log('[pgerr]', e),
})
console.log('lock files:', fs.existsSync(path.join(PG_DIR, 'postmaster.pid')))
try {
  await pg.start()
  console.log('START OK')
  await pg.stop()
  console.log('STOP OK')
} catch (e) {
  console.log('ERREUR:', e && (e.stack || e.message || e))
}
process.exit(0)
