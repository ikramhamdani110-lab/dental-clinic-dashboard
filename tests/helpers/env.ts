// Fichier charge par vitest (voir vitest.config) : base jetable uniquement.
import { readFileSync } from 'node:fs'

function lire(nom: string): string | undefined {
  try {
    for (const ligne of readFileSync('.env.test', 'utf8').split(/\r?\n/)) {
      const valeur = ligne.match(new RegExp(`^${nom}=(.*)$`))?.[1]
      if (valeur !== undefined) return valeur.trim()
    }
  } catch { }
  return undefined
}

// Injecte TEST_DATABASE_URL dans l'environnement des tests si absent.
if (!process.env.TEST_DATABASE_URL) {
  const url = lire('TEST_DATABASE_URL')
  if (url) process.env.TEST_DATABASE_URL = url
}
