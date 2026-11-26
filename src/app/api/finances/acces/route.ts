import { type NextRequest, NextResponse } from 'next/server'
import {
  optionsCookieCsrfFinancier,
  optionsCookieSessionFinanciere,
  FINANCE_CSRF_COOKIE_NAME,
  FINANCE_SESSION_COOKIE_NAME,
} from '@backend/auth/finance-session'
import { ok, routePrivee } from '@backend/http/route-handler'
import { lireCorpsJson, valider } from '@backend/validation/validate'
import { accesFinancierSchema } from '@backend/validation/finances-schemas'
import { verifierMotDePasseFinancier } from '@backend/services/finance-access.service'
/**
 * POST /api/finances/acces — MOT DE PASSE FINANCIER (application de bureau).
 *
 * Route PRIVEE clinique : l'utilisateur doit déjà être connecté à
 * l'application locale (secrétaire ou médecin). Elle vérifie le MOT DE PASSE
 * FINANCIER (distinct du mot de passe du compte) puis, en cas de succès,
 * crée la session financière DÉDIÉE (cookies `sahed_finance_session` +
 * `sahed_finance_csrf`) — exactement la même mécanique que
 * `/api/finances/auth` sur le web. Aucun contournement de `routeFinanciere`.
 *
 * Totalement HORS LIGNE : tout se passe sur le serveur local embarqué.
 */
export const POST = routePrivee(async (request: NextRequest, contexte): Promise<NextResponse> => {
  const corps = await lireCorpsJson(request)
  const donnees = valider(accesFinancierSchema, corps)
  const resultat = await verifierMotDePasseFinancier(donnees.password, contexte.journal)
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
})
