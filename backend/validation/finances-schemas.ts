import { z } from 'zod'
import { problemesMotDePasse } from '@backend/auth/password-policy'

/**
 * =============================================================================
 *  SCHEMAS DE VALIDATION — FINANCES PRIVÉES (§finances)
 * =============================================================================
 *  Complète `backend/validation/schemas.ts` (qui porte les schemas cliniques)
 *  avec les schemas propres à l'espace financier privé du médecin.
 *
 *  RÈGLE DES MONTANTS (§12) : centimes ENTIERS, jamais de flottant. Les
 *  schemas exposent `montantCentimes` (number entier) — la conversion depuis
 *  la saisie en dinars est faite côté client, comme pour les paiements.
 */

/**
 * Date de l'espace financier : ISO locale (YYYY-MM-DD) OU datetime ISO avec
 * fuseau — convertie en Date. Le format court est interprété à midi local
 * (convention du cabinet : une dépense « 2026-11-02 » vaut pour la journée).
 */
const dateFinanciere = z
  .union([
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    z.string().datetime({ offset: true }),
  ])
  .transform((valeur) => new Date(valeur.length === 10 ? `${valeur}T12:00:00` : valeur))

// -----------------------------------------------------------------------------
//  REVENUS MANUELS — argent reçu HORS circuit clinique (§finances-manuel)
// -----------------------------------------------------------------------------

/** Création. */
export const revenuManuelCreationSchema = z.object({
  montantCentimes: z.number().int().positive(),
  date: dateFinanciere,
  categorie: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(1000).optional(),
  /** Clé d'idempotence fournie par le client (anti-doublon §17). */
  idempotencyKey: z.string().trim().min(8).max(120),
})

/** Modification (sans idempotencyKey — jamais modifiable). */
export const revenuManuelModificationSchema = z.object({
  montantCentimes: z.number().int().positive().optional(),
  date: dateFinanciere.optional(),
  categorie: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(1000).optional(),
})

// -----------------------------------------------------------------------------
//  DÉPENSES DU CABINET (matériel, fournitures, loyer…)
// -----------------------------------------------------------------------------

/**
 * Création — le médecin saisit TROIS champs : titre, montant, date.
 *
 * Le montant arrive déjà converti en centimes entiers par le formulaire
 * (`parseMontantEnCentimes`). Une dépense « 0 » n'a aucun sens comptable : elle
 * est refusée plutôt qu'enregistrée silencieusement.
 */
export const depenseCreationSchema = z.object({
  titre: z.string().trim().min(1, 'Le titre est obligatoire.').max(120),
  montantCentimes: z.number().int().positive(),
  date: dateFinanciere,
  /** Rangement interne facultatif — déduit du titre s'il est absent. */
  categorie: z.string().trim().min(1).max(80).optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
})

/** Modification (sans idempotencyKey). */
export const depenseModificationSchema = z.object({
  titre: z.string().trim().min(1, 'Le titre est obligatoire.').max(120).optional(),
  montantCentimes: z.number().int().positive().optional(),
  date: dateFinanciere.optional(),
  categorie: z.string().trim().min(1).max(80).optional(),
})

// -----------------------------------------------------------------------------
//  TRANSACTIONS PERSONNELLES DU MÉDECIN — strictement séparées du cabinet
// -----------------------------------------------------------------------------

/** Création. */
export const transactionPersonnelleCreationSchema = z.object({
  nature: z.enum(['REVENUE', 'DEPENSE', 'DETTE_PERSONNELLE']),
  /** Interprété uniquement si nature = DETTE_PERSONNELLE (DO / DU_PAR_UN_TIERS). */
  direction: z.enum(['DO', 'DU_PAR_UN_TIERS']).optional(),
  montantCentimes: z.number().int().positive(),
  date: dateFinanciere,
  titre: z.string().trim().min(1).max(120),
  note: z.string().trim().max(1000).optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
})

/** Modification (sans idempotencyKey). */
export const transactionPersonnelleModificationSchema = z.object({
  montantCentimes: z.number().int().positive().optional(),
  nature: z.enum(['REVENUE', 'DEPENSE', 'DETTE_PERSONNELLE']).optional(),
  direction: z.enum(['DO', 'DU_PAR_UN_TIERS']).nullable().optional(),
  date: dateFinanciere.optional(),
  titre: z.string().trim().min(1).max(120).optional(),
  note: z.string().trim().max(1000).optional(),
})
// -----------------------------------------------------------------------------
//  ACCES FINANCIER LOCAL (application de bureau) — mot de passe dédié
// -----------------------------------------------------------------------------
/**
 * Saisie du mot de passe financier sur le poste. Le médecin peut soit
 * VERIFIER (mot de passe existant), soit CREER (première utilisation, aucun
 * mot de passe par défaut n'existe), soit CHANGER (ancien + nouveau + conf.).
 * La politique de robustesse est celle du cabinet (`problemesMotDePasse`),
 * vérifiée côté serveur avant hachage Argon2id.
 */
export const accesFinancierSchema = z.object({
  password: z
    .string({ required_error: 'Le mot de passe financier est obligatoire.' })
    .min(1, 'Le mot de passe financier est obligatoire.')
    .max(200, 'Le mot de passe est trop long.'),
})
export const accesFinancierCreationSchema = z
  .object({
    nouveauMotDePasse: z
      .string()
      .min(1, 'Le nouveau mot de passe financier est obligatoire.')
      .max(200, 'Le mot de passe est trop long.')
      .refine(
        (valeur) => problemesMotDePasse(valeur).length === 0,
        'Le mot de passe ne respecte pas la politique de robustesse du cabinet.',
      ),
    confirmation: z.string(),
  })
  .refine((data) => data.nouveauMotDePasse === data.confirmation, {
    message: 'Les deux mots de passe ne correspondent pas.',
    path: ['confirmation'],
  })
export const accesFinancierChangementSchema = z
  .object({
    ancienMotDePasse: z.string().min(1, 'Le mot de passe financier actuel est obligatoire.'),
    nouveauMotDePasse: z
      .string()
      .min(1, 'Le nouveau mot de passe financier est obligatoire.')
      .max(200, 'Le mot de passe est trop long.')
      .refine(
        (valeur) => problemesMotDePasse(valeur).length === 0,
        'Le mot de passe ne respecte pas la politique de robustesse du cabinet.',
      ),
    confirmation: z.string(),
  })
  .refine((data) => data.nouveauMotDePasse === data.confirmation, {
    message: 'Les deux mots de passe ne correspondent pas.',
    path: ['confirmation'],
  })
