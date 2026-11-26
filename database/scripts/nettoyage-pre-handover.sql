-- ==============================================================================
-- NETTOYAGE PRE-LIVRAISON (base LOCALE sahed_clinic)
--
-- Objectif : zero donnees clinique de test/demo, zero sessions obsolete,
-- zero bruit d'audit — mais schema, migrations et comptes utilisateurs
-- PRESERVES. Executable plusieurs fois sans danger (idempotent).
--
-- Ordre inverse des dependances : enfants d'abord, parents ensuite.
-- Tout s'execute dans UNE transaction : soit tout est nettoye, soit rien.
--
-- PRESERVES : users (compte medecin), schema, _prisma_migrations.
-- SUPPRIMES : toutes les donnees cliniques et techniques.
-- ==============================================================================

BEGIN;

-- 1. Donnees techniques d'authentification et d'audit (aucune valeur clinique)
DELETE FROM password_reset_tokens;
DELETE FROM sessions;
DELETE FROM login_attempts;
DELETE FROM activity_logs;

-- 2. Documents (depend des patients)
DELETE FROM documents;

-- 3. Odontogramme (depend des patients)
DELETE FROM odontogram_entries;

-- 4. Traitements : visites d'abord (enfant), puis traitements (parent)
DELETE FROM treatment_visits;
DELETE FROM treatments;

-- 5. Dossiers medicaux (depend des patients)
DELETE FROM medical_records;

-- 6. Finances : corrections, depenses, revenus manuels, transactions perso,
--    paiements, sessions financieres
DELETE FROM payment_corrections;
DELETE FROM expenses;
DELETE FROM manual_incomes;
DELETE FROM personal_transactions;
DELETE FROM payments;
DELETE FROM finance_sessions;

-- 7. Ordonnances : lignes d'abord (enfant), puis ordonnances (parent)
DELETE FROM prescription_items;
DELETE FROM prescriptions;

-- 8. Reprogrammations puis rendez-vous
DELETE FROM appointment_reschedules;
DELETE FROM appointments;

-- 9. Corbeille (references les entites supprimees)
DELETE FROM trash_entries;

-- 10. Patients (parent de tout ce qui precede)
DELETE FROM patients;

-- 11. Compte de TEST `audit@cabinet.dz` : DESACTIVE (reversible), pas supprime,
--     pour conserver l'historique potentiel et permettre une restauration.
UPDATE users
SET "isActive" = false
WHERE lower(email) = 'audit@cabinet.dz';

-- Garde-fou : jamais supprimer ou toucher le compte medecin principal.
-- (aucune instruction ici : l'absence de DELETE sur users est la garantie.)

COMMIT;
