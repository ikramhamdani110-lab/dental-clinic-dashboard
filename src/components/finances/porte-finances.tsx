'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { ApiError, requeteApi } from '@/lib/api-client'
import { evaluerExigencesMotDePasse } from '@backend/auth/password-policy'
/**
 * =============================================================================
 *  PORTE FINANCIÈRE — APPLICATION DE BUREAU (hors ligne)
 * =============================================================================
 *
 *  L'entrée « Finances » du rail n'ouvre JAMAIS directement l'espace
 *  financier : elle arrive ici. Trois états possibles, décidés par le
 *  serveur (`GET /api/finances/acces/mot-de-passe`) :
 *
 *    1. AUCUN mot de passe financier configuré -> CRÉATION (le médecin
 *       choisit son mot de passe ; aucun mot de passe par défaut n'existe).
 *    2. Mot de passe configuré -> VERIFICATION (un seul champ).
 *    3. Vérification réussie -> ouverture de l'espace financier EXISTANT
 *       (`/finances`), via la session financière dédiée créée par l'API.
 *
 *  Sécurité inchangée : l'espace financier reste protégé par SA session
 *  dédiée ; le mot de passe financier est distinct du mot de passe clinique ;
 *  après 5 échecs, blocage temporaire côté serveur.
 */
export function PorteFinances(): React.JSX.Element {
  const router = useRouter()
  const [etat, setEtat] = useState<'chargement' | 'creation' | 'verification'>('chargement')
  const [motDePasse, setMotDePasse] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [visible, setVisible] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)
  /** Messages par champ renvoyés par le serveur (ex. politique, confirmation). */
  const [erreurChamps, setErreurChamps] = useState<Record<string, string>>({})
  const [enCours, setEnCours] = useState(false)

  /** Enregistre une erreur API : message global + messages de champ. */
  function consignerErreur(cause: unknown, defaut: string): void {
    if (cause instanceof ApiError) {
      setErreur(cause.message)
      const champs: Record<string, string> = {}
      for (const item of cause.champs ?? []) champs[item.champ] = item.message
      setErreurChamps(champs)
      return
    }
    setErreur(defaut)
    setErreurChamps({})
  }
  useEffect(() => {
    let demonte = false
    requeteApi<{ configure: boolean }>('/api/finances/acces/mot-de-passe')
      .then((reponse) => {
        if (demonte) return
        setEtat(reponse.configure ? 'verification' : 'creation')
      })
      .catch((cause) => {
        if (demonte) return
        consignerErreur(cause, 'Chargement impossible. Réessayez.')
      })
    return () => {
      demonte = true
    }
  }, [])
  async function soumettre(evenement: React.FormEvent<HTMLFormElement>): Promise<void> {
    evenement.preventDefault()
    setErreur(null)
    setErreurChamps({})
    setEnCours(true)
    try {
      if (etat === 'creation') {
        await requeteApi('/api/finances/acces/mot-de-passe', {
          methode: 'POST',
          corps: { nouveauMotDePasse: motDePasse, confirmation },
        })
        // Mot de passe créé : ouverture IMMÉDIATE avec le même mot de passe.
        // Le médecin vient de le choisir et de le confirmer : lui redemander
        // de le saisir une seconde fois immédiatement n'apporte aucune
        // sécurité et casse le parcours. La session financière dédiée est
        // créée ici, par le serveur, exactement comme à la vérification.
        await requeteApi('/api/finances/acces', {
          methode: 'POST',
          corps: { password: motDePasse },
        })
        router.push('/finances')
        return
      }
      await requeteApi('/api/finances/acces', {
        methode: 'POST',
        corps: { password: motDePasse },
      })
      // Session financière créée (cookies posés) : ouverture de l'espace
      // financier EXISTANT — aucune duplication d'interface.
      router.push('/finances')
    } catch (cause) {
      consignerErreur(cause, 'Vérification impossible. Réessayez.')
      // Le serveur fait autorité sur l'état : un refus indique soit un mot de
      // passe incorrect (on reste en vérification), soit un mot de passe déjà
      // créé alors que l'écran affichait la création (écran périmé) — on bascule
      // alors sur la vérification, pour ne jamais piéger l'utilisateur.
      if (cause instanceof ApiError && cause.code === 'VALIDATION' && etat === 'creation') {
        setEtat('verification')
        setConfirmation('')
      }
      setEnCours(false)
    }
  }
  if (etat === 'chargement') {
    return (
      <div className="porte-finances" role="status">
        <p className="porte-finances-titre">Finances</p>
        <p className="porte-finances-detail">Chargement…</p>
      </div>
    )
  }
  return (
    <div className="porte-finances">
      <p className="porte-finances-titre">Finances</p>
      <p className="porte-finances-detail">
        {etat === 'creation'
          ? 'Première utilisation : choisissez le mot de passe financier du médecin. Il sera demandé à chaque ouverture.'
          : 'Cet espace est protégé. Saisissez le mot de passe financier du médecin.'}
      </p>
      <form onSubmit={soumettre} noValidate>
        {erreur ? (
          <div role="alert" className="porte-finances-erreur">
            {erreur}
          </div>
        ) : null}
        {etat === 'creation' ? (
          <>
            <div className="porte-finances-champ">
              <label htmlFor="porte-finances-mot-de-passe">Nouveau mot de passe financier</label>
              <input
                id="porte-finances-mot-de-passe"
                type={visible ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={motDePasse}
                onChange={(evenement) => setMotDePasse(evenement.target.value)}
                disabled={enCours}
                aria-describedby="porte-finances-exigences"
              />
              {erreurChamps.nouveauMotDePasse ? (
                <p className="porte-finances-erreur-champ" role="alert">
                  {erreurChamps.nouveauMotDePasse}
                </p>
              ) : null}
            </div>
            <div className="porte-finances-champ">
              <label htmlFor="porte-finances-confirmation">Confirmer le mot de passe</label>
              <input
                id="porte-finances-confirmation"
                type={visible ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmation}
                onChange={(evenement) => setConfirmation(evenement.target.value)}
                disabled={enCours}
              />
              {erreurChamps.confirmation ? (
                <p className="porte-finances-erreur-champ" role="alert">
                  {erreurChamps.confirmation}
                </p>
              ) : null}
            </div>
            {/* Exigences affichées AVANT soumission : mêmes règles que le
                serveur (module partagé), aucune découverte par erreur. */}
            <ul id="porte-finances-exigences" className="porte-finances-exigences">
              {evaluerExigencesMotDePasse(motDePasse).map((exigence) => (
                <li
                  key={exigence.id}
                  className={exigence.verifie ? 'exigence-ok' : 'exigence-attente'}
                >
                  {exigence.verifie ? '✓' : '•'} {exigence.libelle}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="porte-finances-champ">
            <label htmlFor="porte-finances-mot-de-passe">Mot de passe financier</label>
            <input
              id="porte-finances-mot-de-passe"
              type={visible ? 'text' : 'password'}
              autoComplete="current-password"
              required
              autoFocus
              value={motDePasse}
              onChange={(evenement) => setMotDePasse(evenement.target.value)}
              disabled={enCours}
            />
          </div>
        )}
        <div className="porte-finances-actions">
          <button
            type="button"
            className="porte-finances-bascule"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          >
            {visible ? 'Masquer' : 'Afficher'}
          </button>
          <button type="submit" className="porte-finances-valider" disabled={enCours}>
            {enCours
              ? 'Vérification…'
              : etat === 'creation'
                ? 'Créer le mot de passe'
                : 'Ouvrir les finances'}
          </button>
        </div>
      </form>
    </div>
  )
}
