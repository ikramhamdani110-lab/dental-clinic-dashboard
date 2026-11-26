import { PagePrivee } from '@/components/layout/page-privee'
import { PorteFinances } from '@/components/finances/porte-finances'
/**
 * PORTE FINANCIÈRE (application de bureau).
 *
 * L'entrée « Finances » du rail arrive ICI, jamais directement sur
 * `/finances` : un mot de passe financier dédié (distinct du compte clinique)
 * est exigé avant toute ouverture. La page vit dans le groupe `(dashboard)` :
 * elle profite de la session clinique existante (secrétaire connectée) tout
 * en restant bloquée derrière le mot de passe financier.
 *
 * L'espace financier lui-même (`/finances`) garde SA protection propre :
 * session dédiée `sahed_finance_session`, créée uniquement après vérification
 * réussie du mot de passe (`POST /api/finances/acces`). Rien n'est contourné.
 *
 * NB : la page vit à `/porte-finances` (et non `/finances`) car le groupe
 * `(finances)` possède déjà la route `/finances` — deux pages parallèles
 * sur un même chemin feraient échouer le build Next.js.
 */
export default function PagePorteFinances(): React.JSX.Element {
  return (
    <PagePrivee titre="Finances">
      <PorteFinances />
    </PagePrivee>
  )
}
