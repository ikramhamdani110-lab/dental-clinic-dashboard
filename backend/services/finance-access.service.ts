import { Prisma } from '@prisma/client'

import { prisma } from '@backend/database/prisma'
import { ACTIONS, journaliser, type JournalContext } from '@backend/services/activity-log.service'
/**
 * =============================================================================
 *  MOT DE PASSE FINANCIER DU MEDECIN — ACCES LOCAL HORS LIGNE
 * =============================================================================
 *
 *  Le site financier privé reste protégé par SA session dédiée
 *  (`finance_sessions`) : rien n'est changé à cette sécurité. Ce service ajoute
 *  une SECONDE porte, utilisée par l'APPLICATION DE BUREAU :
 *
 *    - la secretaire, connectée à l'application clinique locale, voit une
 *      entrée « Finances » dans son rail de navigation ;
 *    - cette entrée ouvre un écran qui demande LE MOT DE PASSE FINANCIER ;
 *    - la vérification réussie CRÉE la session financière dédiée (même
 *      mécanique, même cookie HttpOnly, même CSRF que sur le web) — aucun
 *      contournement de `routeFinanciere`.
 *
 *  SECURITE
 *
 *    - Le mot de passe financier est DISTINCT du mot de passe du compte
 *      clinique : il vit dans sa propre empreinte Argon2id (même politique de
 *      robustesse que partout ailleurs), dans la table `settings` sous une clé
 *      dédiée, JAMAIS en clair.
 *    - Aucun mot de passe par défaut : si aucune empreinte n'existe, l'écran
 *      demande une CRÉATION (le médecin choisit son mot de passe au premier
 *      accès, sur le poste, hors ligne).
 *    - Le changement exige l'ancien mot de passe financier (vérifié côté
 *      serveur). Après changement, toutes les sessions financières ouvertes
 *      sont révoquées.
 *    - Anti-force brute local : 5 échecs consécutifs => blocage 15 minutes,
 *      persisté en base (résiste au redémarrage), compteur remis à zéro au
 *      succès. Chaque événement est tracé dans le journal d'activité.
 */
const CLE_EMPREINTE = 'financeAccessHash'
/** Nombre maximal d'échecs consécutifs avant blocage temporaire. */
const MAX_ECHECS = 5
/** Durée du blocage après les échecs consécutifs maximaux. */
const BLOCAGE_MINUTES = 15
const CLE_ECHECS = 'financeAccessFailures'
const CLE_BLOCAGE = 'financeAccessLockedUntil'

async function lireSetting(cle: string): Promise<string | null> {
  const ligne = await prisma.setting.findUnique({ where: { key: cle } })
  return ligne?.value ?? null
}

async function ecrireSetting(cle: string, valeur: string): Promise<void> {
  await prisma.setting.upsert({
    where: { key: cle },
    create: { key: cle, value: valeur },
    update: { key: cle, value: valeur },
  })
}

/** Indique si le mot de passe financier a déjà été configuré. */
export async function motDePasseFinancierExiste(): Promise<boolean> {
  return (await lireSetting(CLE_EMPREINTE)) !== null
}

/**
 * Réserve la ligne d'empreinte de façon ATOMIQUE.
 *
 * `create` (et non `upsert`) : la contrainte `@id` sur `Setting.key` fait
 * échouer la seconde écriture concurrente (P2002). Deux onglets ouverts sur la
 * porte ne peuvent donc pas écraser l'empreinte l'un de l'autre.
 * Renvoie `false` si une empreinte existe déjà.
 */
async function reserverEmpreinte(valeur: string): Promise<boolean> {
  try {
    await prisma.setting.create({ data: { key: CLE_EMPREINTE, value: valeur } })
    return true
  } catch (erreur) {
    if (erreur instanceof Prisma.PrismaClientKnownRequestError && erreur.code === 'P2002') {
      return false
    }
    throw erreur
  }
}

/**
 * Crée le mot de passe financier (première utilisation uniquement).
 * Refusé si une empreinte existe déjà : la modification passe par
 * `changerMotDePasseFinancier`, qui exige l'ancien mot de passe.
 */
export async function creerMotDePasseFinancier(
  motDePasse: string,
  contexte: JournalContext,
): Promise<void> {
  const { hashPassword } = await import('@backend/auth/password')
  const { erreurs } = await import('@backend/errors/app-error')
  const { problemesMotDePasse } = await import('@backend/auth/password-policy')
  if (await motDePasseFinancierExiste()) {
    throw erreurs.validation(
      'Un mot de passe financier existe déjà. Saisissez-le pour ouvrir les finances.',
      [{ champ: 'nouveauMotDePasse', message: 'Utilisez le mot de passe existant.' }],
    )
  }
  // Politique de robustesse du cabinet (12+ caractères, etc.), côté serveur.
  const problemes = problemesMotDePasse(motDePasse)
  if (problemes.length > 0) {
    throw erreurs.validation('Mot de passe financier refusé.',
      problemes.map((probleme) => ({ champ: 'nouveauMotDePasse', message: probleme })))
  }
  const empreinte = await hashPassword(motDePasse)
  // Écriture ATOMIQUE : si une empreinte a été créée entre-temps (deux onglets
  // sur la porte), on ne l'écrase pas — la création échoue proprement.
  if (!(await reserverEmpreinte(empreinte))) {
    throw erreurs.validation(
      'Un mot de passe financier existe déjà. Saisissez-le pour ouvrir les finances.',
      [{ champ: 'nouveauMotDePasse', message: 'Utilisez le mot de passe existant.' }],
    )
  }
  await ecrireSetting(CLE_ECHECS, '0')
  await prisma.setting.deleteMany({ where: { key: CLE_BLOCAGE } })
  await journaliser(contexte, ACTIONS.MOT_DE_PASSE_FINANCIER_CREE)
}

/**
 * Change le mot de passe financier (ancien mot de passe exigé et vérifié).
 * Après succès, TOUTES les sessions financières ouvertes sont révoquées :
 * un poste déjà déverrouillé doit repasser par le nouveau mot de passe.
 */
export async function changerMotDePasseFinancier(
  ancienMotDePasse: string,
  nouveauMotDePasse: string,
  contexte: JournalContext,
): Promise<void> {
  const { verifyPassword, hashPassword } = await import('@backend/auth/password')
  const { erreurs } = await import('@backend/errors/app-error')
  const empreinte = await lireSetting(CLE_EMPREINTE)
  if (!empreinte) throw erreurs.accesRefuse()
  const ancienValide = await verifyPassword(empreinte, ancienMotDePasse)
  if (!ancienValide) {
    throw erreurs.validation('Mot de passe financier actuel incorrect.', [
      { champ: 'ancienMotDePasse', message: 'Mot de passe actuel incorrect.' },
    ])
  }
  const nouvelleEmpreinte = await hashPassword(nouveauMotDePasse)
  // Le mot de passe financier est partage au niveau du poste/cabinet, et une
  // session peut être rattachée au compte ASSISTANT local. Mettre à jour les
  // sessions des seuls comptes MEDECIN laissait donc les sessions bureau
  // ouvertes après changement du mot de passe. L'empreinte, les compteurs et
  // la révocation de TOUTES les sessions sont atomiques.
  await prisma.$transaction(async (transaction) => {
    await transaction.setting.upsert({
      where: { key: CLE_EMPREINTE },
      create: { key: CLE_EMPREINTE, value: nouvelleEmpreinte },
      update: { value: nouvelleEmpreinte },
    })
    await transaction.setting.upsert({
      where: { key: CLE_ECHECS },
      create: { key: CLE_ECHECS, value: '0' },
      update: { value: '0' },
    })
    await transaction.setting.deleteMany({ where: { key: CLE_BLOCAGE } })
    await transaction.financeSession.updateMany({
      where: { revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: 'Mot de passe financier modifié.' },
    })
  })
  await journaliser(contexte, ACTIONS.MOT_DE_PASSE_FINANCIER_MODIFIE)
}

export interface ResultatVerificationFinanciere {
  ok: boolean
  /** Message français à afficher en cas d'échec ou de blocage. */
  erreur?: string
  /** Minutes restantes avant la fin du blocage (affichage). */
  blocageMinutesRestantes?: number
}

/**
 * Vérifie le mot de passe financier saisi sur le poste.
 * En cas de succès : crée une session financière DÉDIÉE (jetons renvoyés
 * une seule fois, à poser en cookies HttpOnly par la route appelante) — le
 * même mécanisme que `/api/finances/auth`, sans jamais toucher au compte
 * clinique ni à la session de la secrétaire.
 * En cas d'échecs répétés : blocage temporaire (persisté en base, résistant
 * au redémarrage de l'application).
 */
export async function verifierMotDePasseFinancier(
  motDePasse: string,
  contexte: JournalContext,
): Promise<ResultatVerificationFinanciere & { jeton?: string; csrfToken?: string }> {
  const { verifyPassword } = await import('@backend/auth/password')
  const empreinte = await lireSetting(CLE_EMPREINTE)
  if (!empreinte) {
    return { ok: false, erreur: 'Aucun mot de passe financier configuré.' }
  }
  // Blocage actif ?
  const blocageIso = await lireSetting(CLE_BLOCAGE)
  if (blocageIso) {
    const jusquA = new Date(blocageIso).getTime()
    if (jusquA > Date.now()) {
      const minutes = Math.ceil((jusquA - Date.now()) / 60000)
      return {
        ok: false,
        erreur: `Trop de tentatives échouées. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.`,
        blocageMinutesRestantes: minutes,
      }
    }
    await prisma.setting.deleteMany({ where: { key: CLE_BLOCAGE } })
    await ecrireSetting(CLE_ECHECS, '0')
  }
  const valide = await verifyPassword(empreinte, motDePasse)
  if (!valide) {
    const echecs = Number((await lireSetting(CLE_ECHECS)) ?? '0') + 1
    await ecrireSetting(CLE_ECHECS, String(echecs))
    if (echecs >= MAX_ECHECS) {
      const jusquA = new Date(Date.now() + BLOCAGE_MINUTES * 60 * 1000)
      await ecrireSetting(CLE_BLOCAGE, jusquA.toISOString())
      await journaliser(contexte, ACTIONS.ACCES_FINANCIER_LOCAL_BLOQUE)
      return {
        ok: false,
        erreur: `Trop de tentatives échouées. Réessayez dans ${BLOCAGE_MINUTES} minutes.`,
        blocageMinutesRestantes: BLOCAGE_MINUTES,
      }
    }
    await journaliser(contexte, ACTIONS.ACCES_FINANCIER_LOCAL_ECHOUE)
    const restantes = MAX_ECHECS - echecs
    return {
      ok: false,
      erreur: `Mot de passe financier incorrect. ${restantes} tentative${restantes > 1 ? 's' : ''} avant blocage.`,
    }
  }
  // Succès : création de la session dédiée, puis remise à zéro des compteurs.
  //
  // PROPRIÉTAIRE DE LA SESSION — POINT CRITIQUE (bug constaté au cabinet) :
  // l'ancien code cherchait UN compte MEDECIN actif et refusait l'accès
  // (« ACCES_REFUSE », « Vous n'êtes pas autorisé… ») si aucun n'existait. Or
  // l'application de bureau sème le compte clinique avec le rôle ASSISTANT :
  // la création du mot de passe financier réussissait, mais CHAQUE déblocage
  // échouait ensuite.
  //
  // La session financière est donc rattachée au COMPTE CLINIQUE CONNECTÉ :
  // l'identité vient EXCLUSIVEMENT de la session résolue côté serveur
  // (`contexte.sessionUserId`, posé par `routePrivee`) — jamais du corps de la
  // requête. La porte d'entrée reste « session clinique valide + mot de passe
  // financier » ; la session clinique seule n'ouvre rien.
  //
  // Aucun repli sur « un compte quelconque » : si l'identité manque, on refuse.
  // Créer une session financière pour un compte choisi au hasard serait une
  // faille, pas un correctif.
  const identifiantProprietaire = contexte.sessionUserId ?? contexte.userId
  if (!identifiantProprietaire) {
    const { erreurs } = await import('@backend/errors/app-error')
    throw erreurs.accesRefuse()
  }
  const proprietaire = await prisma.user.findFirst({
    where: { id: identifiantProprietaire, isActive: true },
    select: { id: true, email: true, displayName: true },
  })
  if (!proprietaire) {
    const { erreurs } = await import('@backend/errors/app-error')
    throw erreurs.accesRefuse()
  }
  const { creerSessionFinanciere } = await import('@backend/auth/finance-session')
  const { jeton, csrfToken } = await creerSessionFinanciere(proprietaire.id, {
    ipAddress: contexte.ipAddress,
    userAgent: contexte.userAgent,
  })
  // Compteurs remis à zéro SEULEMENT une fois la session réellement créée :
  // un échec de création ne doit pas effacer la protection anti-force brute.
  await ecrireSetting(CLE_ECHECS, '0')
  await prisma.setting.deleteMany({ where: { key: CLE_BLOCAGE } })
  await journaliser(contexte, ACTIONS.ACCES_FINANCIER_LOCAL)
  return { ok: true, jeton, csrfToken }
}
