import { type NextRequest, NextResponse } from 'next/server'
import {
  optionsCookieCsrfFinancier,
  optionsCookieSessionFinanciere,
  FINANCE_CSRF_COOKIE_NAME,
  FINANCE_SESSION_COOKIE_NAME,
} from '@backend/auth/finance-session'
import { ok, routePrivee, type JournalContext } from '@backend/http/route-handler'
import {
  accesFinancierChangementSchema,
  accesFinancierCreationSchema,
} from '@backend/validation/finances-schemas'
import { lireCorpsJson, valider } from '@backend/validation/validate'
import {
  changerMotDePasseFinancier,
  creerMotDePasseFinancier,
  motDePasseFinancierExiste,
  verifierMotDePasseFinancier,
} from '@backend/services/finance-access.service'
/**
 * GET /api/finances/acces/mot-de-passe — état du mot de passe financier.
 * Indique uniquement si le mot de passe financier existe déjà (l'écran en
 * déduit « création » ou « vérification »). Ne révèle AUCUN secret.
 */
export const GET = routePrivee(async (): Promise<NextResponse> => {
  return ok({ configure: await motDePasseFinancierExiste() })
})
/**
 * POST /api/finances/acces/mot-de-passe — création (première utilisation) ou
 * changement (ancien mot de passe exigé). Aucun mot de passe par défaut :
 * la CRÉATION n'est possible que si aucune empreinte n'existe encore.
 *
 * CAS « ÉCRAN PÉRIMÉ » (bug constaté au cabinet) : un écran chargé en état
 * « création » (aucun mot de passe) reste ouvert alors qu'une empreinte existe
 * désormais — page datant d'un chargement précédent, ou création faite dans un
 * autre onglet. Le médecin y saisit son mot de passe EXISTANT : ce n'est pas
 * une erreur de saisie, c'est une ouverture légitime. Ce corps (champ `password`
 * seul, sans `nouveauMotDePasse`) est donc traité comme une VÉRIFICATION et
 * crée la session financière dédiée normalement.
 */
export const POST = routePrivee(async (request: NextRequest, contexte): Promise<NextResponse> => {
  const corps = await lireCorpsJson(request)
  if (!(await motDePasseFinancierExiste())) {
    // PREMIÈRE CONFIGURATION — le médecin choisit son mot de passe.
    const donnees = valider(accesFinancierCreationSchema, corps)
    await creerMotDePasseFinancier(donnees.nouveauMotDePasse, contexte.journal)
    return ok({ cree: true })
  }
  // Écran périmé : formulaire de VÉRIFICATION soumis ici (mot de passe seul).
  const corpsObjet =
    typeof corps === 'object' && corps !== null ? (corps as Record<string, unknown>) : {}
  if (typeof corpsObjet.password === 'string' && corpsObjet.nouveauMotDePasse === undefined) {
    return ouvrirAvecMotDePasse(corpsObjet.password, contexte.journal)
  }
  // CHANGEMENT — l'ancien mot de passe financier est exigé et vérifié.
  const donnees = valider(accesFinancierChangementSchema, corps)
  await changerMotDePasseFinancier(
    donnees.ancienMotDePasse,
    donnees.nouveauMotDePasse,
    contexte.journal,
  )
  return ok({ modifie: true })
})

/**
 * Vérifie le mot de passe financier et pose la session financière dédiée.
 * Même mécanique que `/api/finances/acces` : une seule façon d'ouvrir les
 * finances, jamais une seconde implémentation.
 */
async function ouvrirAvecMotDePasse(
  motDePasse: string,
  journal: JournalContext,
): Promise<NextResponse> {
  const resultat = await verifierMotDePasseFinancier(motDePasse, journal)
  if (!resultat.ok) {
    return NextResponse.json(
      { code: 'ACCES_FINANCIER_REFUSE', message: resultat.erreur ?? 'Accès refusé.' },
      { status: 401 },
    )
  }
  const reponse = ok({ ok: true })
  reponse.cookies.set(FINANCE_SESSION_COOKIE_NAME, resultat.jeton!, optionsCookieSessionFinanciere())
  reponse.cookies.set(FINANCE_CSRF_COOKIE_NAME, resultat.csrfToken!, optionsCookieCsrfFinancier())
  return reponse
}
