// =============================================================================
//  Harnais E2E — CHAINE FINANCE (base JETABLE uniquement)
// =============================================================================
//  Lance `.finance-test` (PostgreSQL embarque sur port dedie) + le serveur Next
//  du runtime de bureau, puis verifie :
//    1. creation du mot de passe financier      6. echecs -> blocage 15 min
//    2. ecran perime (mot de passe seul)        7. deconnexion finance
//    3. deblocage / leave & return              8. redemarrage du serveur
//    4. mauvais mot de passe                    9. changement de mot de passe
//    5. cookies (Secure/HttpOnly/SameSite)     10. isolation vis-a-vis du clinique
//
//  Securite des donnees : ce harnais ne voit QUE `.finance-test`. Il ne connait
//  ni la base du cabinet (AppData) ni la base de developpement.
// =============================================================================
import path from 'node:path'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const APP_ROOT = process.env.SAHED_TEST_APP_ROOT || path.join(racine, 'desktop', 'runtime')
const DATA_DIR = path.join(racine, '.finance-test', 'clinique')
const PG_DIR = path.join(DATA_DIR, 'pg')
const DB_PORT = Number(process.env.SAHED_TEST_DB_PORT || 54341)
const WEB_PORT = Number(process.env.SAHED_TEST_WEB_PORT || 48443)
const DATABASE_URL = `postgresql://sahed:sahed_local_pw@127.0.0.1:${DB_PORT}/sahed_clinic`
const BASE = `http://127.0.0.1:${WEB_PORT}`
const JOURNAL_WEB = path.join(racine, '.finance-test', 'next.log')

// `pg` est embarque dans desktop/runtime/node_modules (utilise par embedded-postgres).
const requireRuntime = createRequire(path.join(APP_ROOT, 'node_modules', 'pg', 'package.json'))
const { Client: PgClient } = requireRuntime('pg')

// ---------------------------------------------------------------------------
//  Rapport : ecrit dans un FICHIER (la sortie console d'un processus long mis
//  en arriere-plan peut etre bufferisee et perdue).
// ---------------------------------------------------------------------------
const FICHIER_RAPPORT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'derniere-sortie.txt')
fs.writeFileSync(FICHIER_RAPPORT, '')
let echecs = 0
let serveur = null

function dire(...args) {
  const ligne = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ')
  fs.appendFileSync(FICHIER_RAPPORT, ligne + '\n')
  console.log(ligne)
}
function check(label, ok, detail = '') {
  dire(`${ok ? 'PASS' : 'FAIL'} — ${label}${detail ? ' | ' + detail : ''}`)
  if (!ok) echecs++
}

/** Termine uniquement les processus PostgreSQL possedes par notre dossier jetable. */
function pidsPostgresDuDossier() {
  const ligne = [
    '-NoProfile', '-NonInteractive', '-Command',
    "Get-CimInstance Win32_Process -Filter \"Name='postgres.exe' OR Name='pg_ctl.exe'\" | " +
    'Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:SAHED_PG_DIR) } | ' +
    'Select-Object -ExpandProperty ProcessId',
  ]
  try {
    const r = spawnSync('powershell.exe', ligne, {
      encoding: 'utf8', timeout: 20000,
      env: { ...process.env, SAHED_PG_DIR: PG_DIR },
    })
    return String(r.stdout || '').split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 0)
  } catch {
    return []
  }
}
async function arreterTout(code) {
  try { serveur?.kill() } catch { }
  for (const pid of pidsPostgresDuDossier()) {
    try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }) } catch { }
  }
  process.exit(code)
}
process.on('SIGINT', () => arreterTout(0))
process.on('uncaughtException', (e) => {
  dire('ERREUR NON INTERCEPTEE : ' + (e?.stack || e?.message || e))
  arreterTout(1)
})
process.on('unhandledRejection', (e) => {
  dire('PROMESSE REJETEE : ' + (e?.stack || e?.message || e))
  arreterTout(1)
})

function requete(url, options = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request(url, options, (res) => {
      let corps = ''
      res.on('data', (d) => (corps += d))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corps }))
    })
    r.on('error', reject)
    if (options.body) r.write(options.body)
    r.end()
  })
}
async function attendre(verif, msMax, libelle) {
  const debut = Date.now()
  while (Date.now() - debut < msMax) {
    try { if (await verif()) return true } catch { }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('Delai depasse : ' + libelle)
}

// ---------------------------------------------------------------------------
//  1. PostgreSQL jetable : nettoyage complet puis demarrage propre
// ---------------------------------------------------------------------------
// Un cluster `initdb` interrompu ne peut pas etre reutilise : on repart
// TOUJOURS d'un dossier neuf. C'est la base de TEST — aucune donnee reelle.
dire('[0] Nettoyage du dossier de test jetable...')
for (const pid of pidsPostgresDuDossier()) {
  try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }) } catch { }
}
await new Promise((res) => setTimeout(res, 800))
fs.rmSync(DATA_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 400 })
fs.mkdirSync(DATA_DIR, { recursive: true })

// Locale figee en anglais : les messages de PostgreSQL doivent etre reconnus par
// embedded-postgres (meme environnement que l'application de bureau).
process.env.LC_ALL = 'C'
process.env.LC_MESSAGES = 'C'
process.env.LANG = 'C'

const modulePg = await import(
  'file:///' + path.join(APP_ROOT, 'node_modules', 'embedded-postgres', 'dist', 'index.js').replace(/\\/g, '/')
)
const EmbeddedPostgres = modulePg.default
const journalPg = []
const pg = new EmbeddedPostgres({
  databaseDir: PG_DIR,
  user: 'sahed',
  password: 'sahed_local_pw',
  port: DB_PORT,
  persistent: true,
  initdbFlags: ['--encoding=UTF8'],
  onLog: (l) => { journalPg.push(String(l).trim()); if (journalPg.length > 80) journalPg.shift() },
  onError: (m) => dire('[pg] ' + m),
})
try {
  dire('[1] Initialisation + demarrage de PostgreSQL (port ' + DB_PORT + ')...')
  await pg.initialise()
  await pg.start()
  await pg.createDatabase('sahed_clinic')
} catch (e) {
  dire('DEMARRAGE POSTGRESQL IMPOSSIBLE : ' + (e?.message ?? e))
  for (const l of journalPg) dire('  ' + l)
  await arreterTout(1)
}
dire('[1] PostgreSQL demarre et base sahed_clinic creee')

// ---------------------------------------------------------------------------
//  2. Migrations + seed (identiques a ceux du bureau)
// ---------------------------------------------------------------------------
const envApp = {
  ...process.env,
  DATABASE_URL,
  NODE_ENV: 'production',
  PASSWORD_PEPPER: 'desktop-local-pepper-sahed-2026-secret',
  APP_URL: BASE,
  SESSION_SECRET: 'desktop-test-secret-32-chars-minimum-OK',
  COOKIE_SECURE: 'false',
  COOKIE_DOMAIN: '',
}
function executer(script, env) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [script], { env, cwd: APP_ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let sortie = ''
    c.stdout.on('data', (d) => (sortie += d))
    c.stderr.on('data', (d) => (sortie += d))
    c.on('exit', (code) => {
      if (code === 0) return resolve(sortie)
      reject(new Error(`code ${code} : ${sortie.slice(-1500)}`))
      return undefined
    })
    c.on('error', reject)
  })
}
try {
  const sortie = await executer(path.join(APP_ROOT, 'desktop', 'migrate.mjs'), envApp)
  dire('[2] Migrations appliquees (' + (sortie.match(/OK :/g) || []).length + ' migration(s))')
  await executer(path.join(APP_ROOT, 'desktop', 'seed.cjs'), {
    ...envApp,
    DOCTOR_EMAIL: 'medecin@cabinet.local',
    DOCTOR_NAME: 'Secretaire',
    DOCTOR_INITIAL_PASSWORD: 'Clinic+123',
    DOCTOR_ROLE: 'ASSISTANT',
    FORCE_FIRST_LOGIN_PASSWORD_CHANGE: 'false',
  })
  dire('[2] Compte clinique de test cree (role ASSISTANT, comme au cabinet)')
} catch (e) {
  dire('MIGRATION/SEED EN ECHEC : ' + e.message)
  await arreterTout(1)
}

// ---------------------------------------------------------------------------
//  3. Serveur Next du runtime de bureau
// ---------------------------------------------------------------------------
function demarrerNext() {
  fs.writeFileSync(JOURNAL_WEB, '')
  const s = spawn(process.execPath, ['server.js'], {
    cwd: path.join(APP_ROOT, 'standalone'),
    env: { ...envApp, PORT: String(WEB_PORT), HOSTNAME: '127.0.0.1', LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  s.stdout.on('data', (d) => fs.appendFileSync(JOURNAL_WEB, String(d)))
  s.stderr.on('data', (d) => fs.appendFileSync(JOURNAL_WEB, String(d)))
  return s
}
serveur = demarrerNext()
await attendre(async () => (await requete(BASE + '/api/health')).status === 200, 60000, 'serveur Next')
dire('[3] Serveur Next du runtime demarre sur ' + BASE)

// ---------------------------------------------------------------------------
//  4. Connexion clinique + bocal de cookies
// ---------------------------------------------------------------------------
const login = await requete(BASE + '/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'medecin@cabinet.local', password: 'Clinic+123' }),
})
check('connexion clinique', login.status === 200, 'status=' + login.status + ' ' + login.corps.slice(0, 160))

const jar = {}
const setCookieFinance = []
function enregistrerCookies(res) {
  for (const ligne of res.headers['set-cookie'] || []) {
    if (ligne.startsWith('sahed_finance_session=')) setCookieFinance.push(ligne)
    const [paire] = ligne.split(';')
    const idx = paire.indexOf('=')
    jar[paire.slice(0, idx).trim()] = paire.slice(idx + 1).trim()
  }
}
enregistrerCookies(login)
const cookieStr = () => Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ')
const csrfClinique = jar['sahed_csrf'] ?? ''
const H = () => ({ 'content-type': 'application/json', cookie: cookieStr(), 'x-csrf-token': csrfClinique })
const debloquer = (mdp) =>
  requete(BASE + '/api/finances/acces', { method: 'POST', headers: H(), body: JSON.stringify({ password: mdp }) })

// --- Porte : etat initial -------------------------------------------------
let r = await requete(BASE + '/api/finances/acces/mot-de-passe', { headers: { cookie: cookieStr() } })
check('GET etat du mot de passe financier', r.status === 200 && JSON.parse(r.corps).configure === false,
  'status=' + r.status + ' ' + r.corps.slice(0, 120))

// --- Creation -------------------------------------------------------------
const MDP1 = 'Finance-Test-2026!x'
r = await requete(BASE + '/api/finances/acces/mot-de-passe', {
  method: 'POST', headers: H(),
  body: JSON.stringify({ nouveauMotDePasse: MDP1, confirmation: MDP1 }),
})
check('creation du mot de passe financier', r.status === 200, 'status=' + r.status + ' ' + r.corps.slice(0, 160))

// --- Empreinte Argon2id en base (jamais en clair) -------------------------
{
  const c = new PgClient({ connectionString: DATABASE_URL })
  await c.connect()
  const q = await c.query("SELECT value FROM settings WHERE key = 'financeAccessHash'")
  await c.end()
  const empreinte = q.rows[0]?.value ?? ''
  check('empreinte stockee en Argon2id (jamais en clair)',
    empreinte.startsWith('$argon2id$') && !empreinte.includes(MDP1),
    empreinte.slice(0, 24) + '...')
}

// --- Ecran perime (formulaire de verification sur la route de creation) ----
r = await requete(BASE + '/api/finances/acces/mot-de-passe', {
  method: 'POST', headers: H(), body: JSON.stringify({ password: MDP1 }),
})
check('ecran perime : mot de passe existant accepte', r.status === 200, 'status=' + r.status + ' ' + r.corps.slice(0, 140))
enregistrerCookies(r)
// Re-creation refusee, empreinte conservee
r = await requete(BASE + '/api/finances/acces/mot-de-passe', {
  method: 'POST', headers: H(),
  body: JSON.stringify({ nouveauMotDePasse: 'Autre-Mdp-2026!y', confirmation: 'Autre-Mdp-2026!y' }),
})
check('re-creation refusee (empreinte conservee)', r.status === 422, 'status=' + r.status + ' ' + r.corps.slice(0, 160))

// --- Deblocage #1 + cookies ----------------------------------------------
r = await debloquer(MDP1)
check('deblocage #1 avec le bon mot de passe', r.status === 200, 'status=' + r.status + ' ' + r.corps.slice(0, 200))
enregistrerCookies(r)
check('session financiere + CSRF poses', 'sahed_finance_session' in jar && 'sahed_finance_csrf' in jar,
  Object.keys(jar).join(','))
const ckSession = setCookieFinance.at(-1) ?? ''
check('cookie finance : sans Secure en HTTP local', ckSession !== '' && !/;\s*secure/i.test(ckSession),
  ckSession.replace(/=[^;]+/, '=...'))
check('cookie finance : HttpOnly + Path=/ + SameSite=Lax',
  /httponly/i.test(ckSession) && /path=\//i.test(ckSession) && /samesite=lax/i.test(ckSession),
  ckSession.replace(/=[^;]+/, '=...'))

// --- Acces aux API financieres -------------------------------------------
r = await requete(BASE + '/api/finances/summary', { headers: { cookie: cookieStr() } })
check('API financiere accessible avec la session dediee', r.status === 200, 'status=' + r.status + ' ' + r.corps.slice(0, 120))

// --- Isolation : session clinique seule refuse ---------------------------
{
  const cookieClinique = `sahed_session=${jar['sahed_session']}; sahed_csrf=${jar['sahed_csrf']}`
  const rr = await requete(BASE + '/api/finances/summary', { headers: { cookie: cookieClinique } })
  check('secretaire (session clinique seule) refusee sur l API finance', rr.status === 401, 'status=' + rr.status)
}

// --- Mauvais mot de passe -----------------------------------------------
r = await debloquer('MAUVAIS-mot-de-passe-1!')
check('mauvais mot de passe refuse (message francais)',
  r.status === 401 && /Mot de passe financier incorrect/.test(r.corps),
  'status=' + r.status + ' ' + r.corps.slice(0, 140))

// --- Leave & return (deuxieme et troisieme ouverture) --------------------
for (let i = 2; i <= 3; i++) {
  const rr = await debloquer(MDP1)
  check('deblocage #' + i + ' (quitter puis revenir)', rr.status === 200, 'status=' + rr.status)
  enregistrerCookies(rr)
}

// --- Redemarrage du serveur Next (session conservée en base) -------------
serveur.kill()
await new Promise((res) => setTimeout(res, 2000))
serveur = demarrerNext()
await attendre(async () => (await requete(BASE + '/api/health')).status === 200, 60000, 'serveur Next (relance)')
r = await requete(BASE + '/api/finances/summary', { headers: { cookie: cookieStr() } })
check('session financiere survit au redemarrage du serveur', r.status === 200, 'status=' + r.status)
r = await debloquer(MDP1)
check('deblocage apres redemarrage', r.status === 200, 'status=' + r.status)
enregistrerCookies(r)

// --- Blocage anti-force brute (5 echecs) ---------------------------------
const statuts = []
for (let i = 0; i < 5; i++) statuts.push((await debloquer('Mauvais-Mdp-2026!' + i)).status)
check('5 mauvais essais refuses', statuts.every((s) => s === 401), statuts.join(','))
r = await debloquer(MDP1)
check('bon mot de passe BLOQUE apres 5 echecs',
  r.status === 401 && /Trop de tentatives/.test(r.corps), 'status=' + r.status + ' ' + r.corps.slice(0, 140))
{
  const c = new PgClient({ connectionString: DATABASE_URL })
  await c.connect()
  const q = await c.query("SELECT value FROM settings WHERE key = 'financeAccessLockedUntil'")
  check('blocage persiste en base (resiste au redemarrage)', q.rowCount === 1, q.rows[0]?.value ?? 'absent')
  // Le harnais doit pouvoir continuer : on expire le blocage (base JETABLE).
  await c.query("DELETE FROM settings WHERE key IN ('financeAccessLockedUntil','financeAccessFailures')")
  await c.end()
}
r = await debloquer(MDP1)
check('deblocage possible une fois le blocage leve', r.status === 200, 'status=' + r.status)
enregistrerCookies(r)

// --- Deconnexion financiere ---------------------------------------------
r = await requete(BASE + '/api/finances/auth', {
  method: 'DELETE',
  headers: { cookie: cookieStr(), 'content-type': 'application/json', 'x-finance-csrf-token': jar['sahed_finance_csrf'] },
})
check('deconnexion financiere (reveque la session)', r.status === 200, 'status=' + r.status)
delete jar['sahed_finance_session']
delete jar['sahed_finance_csrf']
r = await requete(BASE + '/api/finances/summary', { headers: { cookie: cookieStr() } })
check('apres deconnexion : API finance refusee', r.status === 401, 'status=' + r.status)
r = await debloquer(MDP1)
check('apres deconnexion : nouveau deblocage OK', r.status === 200, 'status=' + r.status)
enregistrerCookies(r)

// --- Changement de mot de passe + revocation ----------------------------
const MDP2 = 'Finance-Test-2027!z'
const sessionAvant = jar['sahed_finance_session']
const csrfAvant = jar['sahed_finance_csrf']
r = await requete(BASE + '/api/finances/acces/mot-de-passe', {
  method: 'POST', headers: H(),
  body: JSON.stringify({ ancienMotDePasse: MDP1, nouveauMotDePasse: MDP2, confirmation: MDP2 }),
})
check('changement du mot de passe financier', r.status === 200, 'status=' + r.status + ' ' + r.corps.slice(0, 160))
{
  const cookieAvant = `sahed_session=${jar['sahed_session']}; sahed_finance_session=${sessionAvant}; sahed_finance_csrf=${csrfAvant}`
  const rr = await requete(BASE + '/api/finances/summary', { headers: { cookie: cookieAvant } })
  check('les sessions financieres precedentes sont revoquees', rr.status === 401, 'status=' + rr.status)
}
r = await debloquer(MDP1)
check('ancien mot de passe refuse', r.status === 401 && /incorrect/.test(r.corps), 'status=' + r.status)
r = await debloquer(MDP2)
check('nouveau mot de passe accepte', r.status === 200, 'status=' + r.status)
enregistrerCookies(r)
r = await requete(BASE + '/api/finances/summary', { headers: { cookie: cookieStr() } })
check('API financiere accessible avec le nouveau mot de passe', r.status === 200, 'status=' + r.status)

// --- Persistance : nouvelle connexion clinique, meme mot de passe -------
r = await requete(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'medecin@cabinet.local', password: 'Clinic+123' }),
})
check('reconnexion clinique (retour au tableau de bord)', r.status === 200, 'status=' + r.status)
for (const k of Object.keys(jar)) delete jar[k]
enregistrerCookies(r)
const csrf2 = jar['sahed_csrf'] ?? ''
r = await requete(BASE + '/api/finances/acces', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieStr(), 'x-csrf-token': csrf2 },
  body: JSON.stringify({ password: MDP2 }),
})
check('mot de passe financier toujours valide dans une nouvelle session clinique', r.status === 200, 'status=' + r.status)

// --- Erreurs serveur dans le journal Next ? -----------------------------
const journalNext = fs.readFileSync(JOURNAL_WEB, 'utf8')
check('aucune erreur serveur dans le journal Next',
  !/"niveau":"error"/.test(journalNext) && !/Erreur serveur inattendue/.test(journalNext),
  journalNext.split('\n').filter((l) => /error/i.test(l)).slice(0, 3).join(' // ') || 'journal propre')

dire('\n===== FIN — echecs : ' + echecs + ' =====')
await arreterTout(echecs > 0 ? 1 : 0)
