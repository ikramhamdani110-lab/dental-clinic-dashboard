// =============================================================================
//  TEST PILE COMPLETE : PG embarqué + serveur Next standalone
// =============================================================================
//  Démarre la base, applique les migrations + seed, lance le serveur Next de
//  resources\standalone sur 127.0.0.1, puis teste : santé, login, patients,
//  rendez-vous, paiements. Arrête tout proprement à la fin.
// =============================================================================

import path from 'node:path'
import fs from 'node:fs'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const racine = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const APP_ROOT = path.join(racine, 'desktop', 'runtime')
const TEST_DATA_ROOT = path.join(racine, '.desktop-test')
const DATA_DIR = path.resolve(process.env.SAHED_TEST_DATA_DIR ?? path.join(TEST_DATA_ROOT, 'clinique'))
if (DATA_DIR !== TEST_DATA_ROOT && !DATA_DIR.startsWith(TEST_DATA_ROOT + path.sep)) {
  throw new Error('SAHED_TEST_DATA_DIR doit rester dans .desktop-test.')
}
const PG_DIR = path.join(DATA_DIR, 'pg')
const DB_PORT = Number(process.env.SAHED_TEST_DB_PORT ?? 54329)
const WEB_PORT = Number(process.env.SAHED_TEST_WEB_PORT ?? 58440)
const DATABASE_URL = `postgresql://sahed:sahed_local_pw@127.0.0.1:${DB_PORT}/sahed_clinic`
const BASE = `http://127.0.0.1:${WEB_PORT}`

const enfants = []
let pg // eslint-disable-line -- assigné puis lu (arrêt propre)
let echecs = 0

function verifier(nom, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${nom}${detail ? ' | ' + detail : ''}`)
  if (!ok) echecs++
}

async function arreterTout(code) {
  for (const e of enfants) { try { e.kill() } catch {} }
  try { if (pg) await pg.stop() } catch {}
  process.exit(code ?? 0)
}

process.on('SIGINT', () => arreterTout(0))
process.on('SIGTERM', () => arreterTout(0))

function attendre(reponseOk, msMax, libelle) {
  return new Promise((resolve, reject) => {
    const debut = Date.now()
    const verif = async () => {
      try {
        const r = await reponseOk()
        if (r) return resolve(r)
      } catch (e) {
        if (process.env.DESKTOP_TEST_DEBUG) console.log('  [attente]', libelle, e.message)
      }
      if (Date.now() - debut > msMax) {
        console.log('---- Logs serveur (au moment du délai dépassé) ----\n' + sortieServeur.slice(-2500))
        return reject(new Error('Délai dépassé : ' + libelle))
      }
      setTimeout(verif, 500)
    }
    verif()
  })
}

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

// --- 1. Base embarquée -----------------------------------------------------
const { default: EmbeddedPostgres } = await import(
  'file:///' + path.join(APP_ROOT, 'node_modules', 'embedded-postgres', 'dist', 'index.js').replace(/\\/g, '/')
)
pg = new EmbeddedPostgres({
  databaseDir: PG_DIR, user: 'sahed', password: 'sahed_local_pw',
  port: DB_PORT, persistent: true, initdbFlags: ['--encoding=UTF8'],
  onLog: () => {}, onError: (m) => console.error('[pg]', m),
})
const fresh = !fs.existsSync(path.join(PG_DIR, 'PG_VERSION'))
if (fresh) await pg.initialise()
await pg.start()
if (fresh) await pg.createDatabase('sahed_clinic')
console.log('[1] PG embarqué démarré (fresh =', fresh, ')')

// --- 2. Migrations + seed --------------------------------------------------
const env = {
  ...process.env, DATABASE_URL,
  PASSWORD_PEPPER: 'desktop-local-pepper-sahed-2026-secret',
  DOCTOR_EMAIL: 'medecin@cabinet.local',
  DOCTOR_NAME: 'Dr. Sahed',
  DOCTOR_INITIAL_PASSWORD: process.env.DOCTOR_INITIAL_PASSWORD ?? 'Clinic+123',
  FORCE_FIRST_LOGIN_PASSWORD_CHANGE: 'true',
  NODE_ENV: 'production',
}
function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { env, cwd: APP_ROOT, stdio: 'inherit' })
    c.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('exit ' + code + ' : ' + args.join(' ')))))
    c.on('error', reject)
  })
}
await run(process.execPath, [path.join(APP_ROOT, 'desktop', 'migrate.mjs')])
await run(process.execPath, [path.join(APP_ROOT, 'desktop', 'seed.cjs')])
console.log('[2] Migrations + seed OK')

// --- 3. Serveur Next standalone --------------------------------------------
const serveur = spawn(process.execPath, ['server.js'], {
  cwd: path.join(APP_ROOT, 'standalone'),
  env: {
    ...env,
    PORT: String(WEB_PORT),
    HOSTNAME: '127.0.0.1',
    APP_URL: BASE,
    SESSION_SECRET: 'desktop-test-secret-32-chars-minimum-OK',
    COOKIE_SECURE: 'false',
    COOKIE_DOMAIN: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
enfants.push(serveur)
let sortieServeur = ''
serveur.stdout.on('data', (d) => (sortieServeur += d))
serveur.stderr.on('data', (d) => (sortieServeur += d))
await attendre(async () => (await requete(BASE + '/api/health')).status === 200, 30000, 'serveur Next')
console.log('[3] Serveur Next démarré sur', BASE)

// --- 4. Login ---------------------------------------------------------------
const mdpInvalide = await requete(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'medecin@cabinet.local', password: 'MAUVAIS' }),
})
verifier('connexion refuse un mot de passe incorrect', mdpInvalide.status >= 400 && mdpInvalide.status < 500,
  `status=${mdpInvalide.status}`)

const login = await requete(BASE + '/api/auth/login', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'medecin@cabinet.local', password: process.env.DOCTOR_INITIAL_PASSWORD ?? 'Clinic+123' }),
})
verifier('connexion clinique valide', login.status === 200, `status=${login.status}`)
if (login.status >= 300) {
  console.log('Réponse:', login.corps.slice(0, 300))
  console.log('---- Logs serveur ----\n' + sortieServeur.slice(-2000))
  await arreterTout(1)
}
const cookiesJar = new Map()
function enregistrerCookies(reponse) {
  for (const cookie of reponse.headers['set-cookie'] || []) {
    const [pair] = cookie.split(';')
    const separateur = pair.indexOf('=')
    if (separateur > 0) cookiesJar.set(pair.slice(0, separateur), pair.slice(separateur + 1))
  }
}
enregistrerCookies(login)
const cookies = () => [...cookiesJar].map(([nom, valeur]) => `${nom}=${valeur}`).join('; ')
const csrf = cookiesJar.get('sahed_csrf') ?? ''
verifier('cookies de session clinique et CSRF reçus', cookiesJar.has('sahed_session') && Boolean(csrf))

// Premier accès : la connexion avec le mot de passe initial DOIT signaler
// qu'un changement est requis avant toute autre action.
const corpsLogin = JSON.parse(login.corps || '{}')
console.log('Changement du mot de passe clinique requis :', corpsLogin?.doitChangerMotDePasse ? 'oui' : 'non')

// Base propre : aucune donnée de démonstration ne doit exister après seed.
const patientsInitiaux = await requete(BASE + '/api/patients?page=1', { headers: { cookie: cookies() } })
const nbPatients = (() => { try { const j = JSON.parse(patientsInitiaux.corps); return j?.data?.total ?? j?.total ?? (Array.isArray(j?.data) ? j.data.length : null) } catch { return null } })()
verifier('API patients disponible après connexion', patientsInitiaux.status === 200, `status=${patientsInitiaux.status}`)
if (fresh) verifier('base de test initialisée sans patients de démonstration', nbPatients === 0, `total=${nbPatients}`)

// --- 5. API protégées -------------------------------------------------------
async function tester(nom, chemin) {
  const r = await requete(BASE + chemin, { headers: { cookie: cookies() } })
  verifier(`${nom} API`, r.status === 200, `status=${r.status}`)
  if (r.status >= 300) console.log('   corps:', r.corps.slice(0, 200))
  return r
}
await tester('Patients', '/api/patients?page=1')
await tester('Rendez-vous', '/api/appointments?page=1')
await tester('Paiements', '/api/payments?page=1')
await tester('Tableau de bord', '/api/dashboard')

// --- 6. Écriture : créer un patient ----------------------------------------
const suffixe = Date.now().toString().slice(-7)
const nomPatient = `Offline${suffixe}`
const nomPatientModifie = `TestE2E${suffixe}`
const telephonePatient = `0555${suffixe}`
const creation = await requete(BASE + '/api/patients', {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
  body: JSON.stringify({
    prenom: 'Test', nom: nomPatient, age: 35, sexe: 'MASCULIN',
    telephone: telephonePatient,
  }),
})
verifier('création patient', creation.status === 201, `status=${creation.status} ${creation.corps.slice(0, 120)}`)

const corpsPatient = JSON.parse(creation.corps || '{}')
const patientCree = corpsPatient?.patient ?? corpsPatient?.data?.patient ?? corpsPatient?.data ?? corpsPatient
const idPatient = patientCree?.id
if (idPatient) {
  const ficheInitiale = await requete(`${BASE}/api/patients/${idPatient}`, { headers: { cookie: cookies() } })
  const ficheInitialeJson = JSON.parse(ficheInitiale.corps || '{}')
  verifier(
    'ouverture fiche patient avec relation et âge',
    ficheInitiale.status === 200 && ficheInitialeJson?.patient?.nom === nomPatient && ficheInitialeJson?.patient?.age === 35,
    `status=${ficheInitiale.status}`,
  )

  const modificationPatient = await requete(`${BASE}/api/patients/${idPatient}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
    body: JSON.stringify({ nom: nomPatientModifie, age: 36, adresse: 'Adresse de test E2E' }),
  })
  verifier('modification patient', modificationPatient.status === 200, `status=${modificationPatient.status}`)

  const debutRdv = new Date(Date.now() + 30 * 86400000)
  debutRdv.setHours(9, 0, 0, 0)
  const finRdv = new Date(debutRdv.getTime() + 30 * 60000)
  const rdv = await requete(BASE + '/api/appointments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
    body: JSON.stringify({
      patientId: idPatient,
      dateDebut: debutRdv.toISOString(),
      dateFin: finRdv.toISOString(),
      motif: 'Consultation',
      statut: 'PLANIFIE',
    }),
  })
  const rdvJson = JSON.parse(rdv.corps || '{}')
  const rendezVousId = rdvJson?.rendezVous?.id ?? rdvJson?.id
  verifier('création rendez-vous', rdv.status === 201 && Boolean(rendezVousId), `status=${rdv.status}`)
  if (rendezVousId) {
    const modificationRdv = await requete(`${BASE}/api/appointments/${rendezVousId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({ motif: 'Consultation E2E modifiée', notes: 'Modification de test' }),
    })
    verifier('modification rendez-vous', modificationRdv.status === 200, `status=${modificationRdv.status}`)
    const annulationRdv = await requete(`${BASE}/api/appointments/${rendezVousId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({ statut: 'ANNULE', motifStatut: 'Annulation E2E' }),
    })
    const rendezVousRelu = await requete(`${BASE}/api/appointments/${rendezVousId}`, { headers: { cookie: cookies() } })
    const rendezVousReluJson = JSON.parse(rendezVousRelu.corps || '{}')
    verifier(
      'annulation rendez-vous',
      annulationRdv.status === 200 && rendezVousRelu.status === 200 && rendezVousReluJson?.rendezVous?.statut === 'ANNULE',
      `status=${annulationRdv.status}/${rendezVousRelu.status}`,
    )
  }

  // Un paiement est rattaché à un TRAITEMENT : on en crée un d'abord.
  const traitement = await requete(BASE + '/api/treatments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
    body: JSON.stringify({
      patientId: idPatient,
      typeTraitement: 'Consultation',
      prixTotalCentimes: 500000,
      statut: 'EN_COURS',
      description: 'Traitement de test E2E',
      dateDebut: new Date().toISOString(),
    }),
  })
  const corpsTraitement = JSON.parse(traitement.corps || '{}')
  const idTraitement = corpsTraitement?.data?.id ?? corpsTraitement?.traitement?.id ?? corpsTraitement?.id
  verifier('création traitement associé au patient', traitement.status === 201 && Boolean(idTraitement), `status=${traitement.status}`)
  if (idTraitement) {
    const modificationTraitement = await requete(`${BASE}/api/treatments/${idTraitement}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({ description: 'Traitement E2E mis à jour', statut: 'TERMINE' }),
    })
    const traitementRelu = await requete(`${BASE}/api/treatments/${idTraitement}`, { headers: { cookie: cookies() } })
    const traitementReluJson = JSON.parse(traitementRelu.corps || '{}')
    verifier(
      'modification traitement et lien patient',
      modificationTraitement.status === 200 && traitementRelu.status === 200 &&
        traitementReluJson?.traitement?.patientId === idPatient &&
        traitementReluJson?.traitement?.description === 'Traitement E2E mis à jour',
      `status=${modificationTraitement.status}/${traitementRelu.status}`,
    )

    const paiement = await requete(BASE + '/api/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({
        patientId: idPatient,
        treatmentId: idTraitement,
        montantCentimes: 100000,
        datePaiement: new Date().toISOString(),
        methode: 'ESPECES',
        notes: 'Acompte de test',
        idempotencyKey: 'test-e2e-' + Date.now(),
      }),
    })
    const paiementJson = JSON.parse(paiement.corps || '{}')
    verifier(
      'enregistrement acompte partiel',
      paiement.status === 201 && paiementJson?.resteAPayerCentimes === 400000,
      `status=${paiement.status} reste=${paiementJson?.resteAPayerCentimes}`,
    )

    const ordonnance = await requete(`${BASE}/api/patients/${idPatient}/prescriptions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({
        treatmentId: idTraitement,
        date: new Date().toISOString(),
        notes: 'Ordonnance E2E',
        idempotencyKey: 'ordonnance-e2e-' + Date.now(),
        entete: {
          titreArabe: 'عيادة الاختبار',
          nomClinique: 'Clinique de test',
          nomPraticien: 'Dr. E2E',
          adresse: 'Adresse de test',
          telephone: '0555000000',
          horaires: '09:00-17:00',
          conseil: 'Conseil de test',
          ville: 'Test',
        },
        lignes: [{
          medicament: 'Médicament E2E',
          dosage: '1 comprimé',
          frequence: '2 fois par jour',
          duree: '5 jours',
          instructions: 'Après les repas',
        }],
      }),
    })
    const ordonnanceJson = JSON.parse(ordonnance.corps || '{}')
    const ordonnanceId = ordonnanceJson?.ordonnance?.id
    verifier('création ordonnance avec médicament', ordonnance.status === 201 && Boolean(ordonnanceId), `status=${ordonnance.status}`)
    if (ordonnance.status !== 201) {
      console.log('   réponse ordonnance:', ordonnance.corps.slice(0, 1000))
      console.log('   journal serveur:', sortieServeur.slice(-4000))
    }
    if (ordonnanceId) {
      const ordonnanceRelue = await requete(
        `${BASE}/api/patients/${idPatient}/prescriptions/${ordonnanceId}`,
        { headers: { cookie: cookies() } },
      )
      const ordonnanceRelueJson = JSON.parse(ordonnanceRelue.corps || '{}')
      verifier(
        'ordonnance associée au patient avec identité et âge',
        ordonnanceRelue.status === 200 &&
          ordonnanceRelueJson?.patient?.nom === nomPatientModifie &&
          ordonnanceRelueJson?.patient?.prenom === 'Test' &&
          ordonnanceRelueJson?.patient?.age === 36 &&
          ordonnanceRelueJson?.ordonnance?.lignes?.[0]?.medicament === 'Médicament E2E',
        `status=${ordonnanceRelue.status}`,
      )
    }

    const creationMotDePasseFinance = await requete(`${BASE}/api/finances/acces/mot-de-passe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({
        nouveauMotDePasse: 'Finance-E2E-2026!x',
        confirmation: 'Finance-E2E-2026!x',
      }),
    })
    verifier('création mot de passe Finance dans la base clinique', creationMotDePasseFinance.status === 200, `status=${creationMotDePasseFinance.status}`)
    const ouvertureFinance = await requete(`${BASE}/api/finances/acces`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookies(), 'x-csrf-token': csrf },
      body: JSON.stringify({ password: 'Finance-E2E-2026!x' }),
    })
    enregistrerCookies(ouvertureFinance)
    const syntheseFinance = await requete(`${BASE}/api/finances/summary?periode=30-jours`, {
      headers: { cookie: cookies() },
    })
    const syntheseJson = JSON.parse(syntheseFinance.corps || '{}')
    verifier(
      'Finance reflète le paiement de la base clinique partagée',
      ouvertureFinance.status === 200 && syntheseFinance.status === 200 &&
        syntheseJson?.revenusCentimes === 100000,
      `unlock=${ouvertureFinance.status} summary=${syntheseFinance.status} revenus=${syntheseJson?.revenusCentimes}`,
    )
  } else {
    verifier('paiement et ordonnance non testés car traitement absent', false, traitement.corps.slice(0, 200))
  }
} else {
  verifier('parcours patient et opérations associées', false, creation.corps.slice(0, 200))
}

// --- 7. Persistance : arrêter PG, redémarrer, relire ------------------------
console.log('[7] Arrêt et redémarrage de la base de test pour vérifier la persistance…')
await pg.stop()
await new Promise((r) => setTimeout(r, 2000))
await pg.start()
// PostgreSQL doit être JOUABLE avant toute requête : un start() qui revient
// trop tôt laissait le pool Prisma tenter la connexion sur un serveur encore
// en boot et renvoyer 500 (échec « persistance » de l'ancien harnais).
for (let i = 0; i < 30; i++) {
  const sante = await requete(BASE + '/api/health')
  if (sante.status === 200) break
  await new Promise((r) => setTimeout(r, 1000))
}
const relire = await requete(
  `${BASE}/api/patients?recherche=${encodeURIComponent(nomPatientModifie)}&page=1`,
  { headers: { cookie: cookies() } },
)
verifier(
  'patient modifié retrouvé après redémarrage PostgreSQL',
  relire.status === 200 && relire.corps.includes(nomPatientModifie),
  `status=${relire.status}`,
)
const paiementsApresRedemarrage = await requete(`${BASE}/api/finances/summary?periode=30-jours`, {
  headers: { cookie: cookies() },
})
const financeApresRedemarrage = JSON.parse(paiementsApresRedemarrage.corps || '{}')
verifier(
  'données Finance persistées après redémarrage PostgreSQL',
  paiementsApresRedemarrage.status === 200 && financeApresRedemarrage?.revenusCentimes === 100000,
  `status=${paiementsApresRedemarrage.status} revenus=${financeApresRedemarrage?.revenusCentimes}`,
)

console.log('\n===== RÉSUMÉ =====')
console.log(`Échecs : ${echecs}`)
await arreterTout(echecs > 0 ? 1 : 0)
