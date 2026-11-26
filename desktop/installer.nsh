; =============================================================================
;  CORRECTIF ACL POST-INSTALLATION — Clinique Sahed
; =============================================================================
;  PROBLEME OBSERVE (poste reel) :
;    Le dossier d'installation peut contenir une ACE AppContainer héritée SANS
;    l'entrée « ALL APPLICATION PACKAGES ». Les processus sandboxés d'Electron
;    (GPU, utilitaires, renderer) tournent alors sous un token AppContainer au
;   quel Windows REFUSE l'accès au dossier — l'application meurt avant toute
;    exécution du code applicatif : aucune fenêtre, AUCUNE ligne dans
;    startup.log, diagnostic quasi impossible. Message fiable (log Chromium) :
;    « Sandboxed processes cannot read <dossier> : its ACL has an entry for an
;    AppContainer package SID but none for ALL APPLICATION PACKAGES ».
;
;  CORRECTIF : après la copie des fichiers, accorder explicitement la lecture
;  à « ALL APPLICATION PACKAGES » (S-1-15-2-1) sur le dossier d'installation,
;  récursif. Lecture seule (RX) : aucune exigence d'écriture — les données
;  cliniques persistent dans AppData\Roaming\Clinique Sahed.
;
;  Idempotent : réexécuter ne duplique rien (icacls remplace l'ACE existante).
; =============================================================================

!macro customInstall
  ; RX = lecture+exécution, suffisant pour le sandbox Chromium.
  nsExec::ExecToLog 'icacls "$INSTDIR" /grant "*S-1-15-2-1:(OI)(CI)(RX)" /T /C /Q'
!macroend

!macro customUnInstall
  ; Ne touche JAMAIS aux données cliniques (AppData) — rien à faire ici.
!macroend
