# Execute le nettoyage pre-livraison sur la base LOCALE et verifie les compteurs.
$ErrorActionPreference = 'Stop'
$bin = 'C:\Program Files\PostgreSQL\16\bin'
$env:PGPASSWORD = (Get-Content sauvegardes\pg-pass.txt -Raw).Trim()

$qAvant  = 'SELECT ''patients'', count(*) FROM patients UNION ALL SELECT ''appointments'', count(*) FROM appointments UNION ALL SELECT ''prescriptions'', count(*) FROM prescriptions UNION ALL SELECT ''prescription_items'', count(*) FROM prescription_items UNION ALL SELECT ''payments'', count(*) FROM payments UNION ALL SELECT ''finance_sessions'', count(*) FROM finance_sessions UNION ALL SELECT ''medical_records'', count(*) FROM medical_records UNION ALL SELECT ''treatments'', count(*) FROM treatments UNION ALL SELECT ''treatment_visits'', count(*) FROM treatment_visits UNION ALL SELECT ''documents'', count(*) FROM documents UNION ALL SELECT ''odontogram_entries'', count(*) FROM odontogram_entries UNION ALL SELECT ''trash_entries'', count(*) FROM trash_entries UNION ALL SELECT ''activity_logs'', count(*) FROM activity_logs UNION ALL SELECT ''login_attempts'', count(*) FROM login_attempts UNION ALL SELECT ''sessions'', count(*) FROM sessions UNION ALL SELECT ''users'', count(*) FROM users;'
$qApres  = 'SELECT ''patients'', count(*) FROM patients UNION ALL SELECT ''appointments'', count(*) FROM appointments UNION ALL SELECT ''prescriptions'', count(*) FROM prescriptions UNION ALL SELECT ''prescription_items'', count(*) FROM prescription_items UNION ALL SELECT ''payments'', count(*) FROM payments UNION ALL SELECT ''finance_sessions'', count(*) FROM finance_sessions UNION ALL SELECT ''medical_records'', count(*) FROM medical_records UNION ALL SELECT ''treatments'', count(*) FROM treatments UNION ALL SELECT ''treatment_visits'', count(*) FROM treatment_visits UNION ALL SELECT ''documents'', count(*) FROM documents UNION ALL SELECT ''odontogram_entries'', count(*) FROM odontogram_entries UNION ALL SELECT ''trash_entries'', count(*) FROM trash_entries UNION ALL SELECT ''activity_logs'', count(*) FROM activity_logs UNION ALL SELECT ''login_attempts'', count(*) FROM login_attempts UNION ALL SELECT ''sessions'', count(*) FROM sessions UNION ALL SELECT ''users'', count(*) FROM users UNION ALL SELECT ''users_actifs'', count(*) FROM users WHERE "isActive" IS TRUE;'

Write-Output "== COMPTEURS AVANT =="
$qAvant | & "$bin\psql.exe" -h localhost -U sahed_app -d sahed_clinic -t -A -F '|'

Write-Output ""
Write-Output "== NETTOYAGE (transaction) =="
Get-Content database\scripts\nettoyage-pre-handover.sql -Raw | & "$bin\psql.exe" -h localhost -U sahed_app -d sahed_clinic -v ON_ERROR_STOP=1 -q
if ($LASTEXITCODE -ne 0) { Write-Output "NETTOYAGE: ECHEC - transaction annulee"; exit 1 }
Write-Output "NETTOYAGE: OK"

Write-Output ""
Write-Output "== COMPTEURS APRES =="
$qApres | & "$bin\psql.exe" -h localhost -U sahed_app -d sahed_clinic -t -A -F '|'

Write-Output ""
Write-Output "== COMPTES UTILISATEURS CONSERVES =="
'SELECT email, role, "isActive" FROM users ORDER BY email;' | & "$bin\psql.exe" -h localhost -U sahed_app -d sahed_clinic -t -A -F '|'
