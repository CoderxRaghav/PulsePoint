param([string]$RootCertificate='C:\Users\tiwar\Downloads\prod-ca-2021.crt',[switch]$SyntheticPlans)
$ErrorActionPreference='Stop'
$repository=Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
Set-Location -LiteralPath $repository
$certificate=(Resolve-Path -LiteralPath $RootCertificate).Path.Replace('\','/')
if ($certificate.Contains("'") -or $certificate -match '[\r\n]') { throw 'Unsupported certificate path' }
$output=Join-Path $repository ('test-results/performance/database-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.txt')
New-Item -ItemType Directory -Path (Split-Path $output -Parent) -Force | Out-Null
Remove-Item Env:PGPASSWORD,Env:PGSERVICE,Env:PGSERVICEFILE,Env:PGOPTIONS -ErrorAction SilentlyContinue
$env:PGPASSFILE=Join-Path $repository 'test-results/performance/password-files-disabled'
$connection="host=aws-0-ap-northeast-1.pooler.supabase.com port=5432 dbname=postgres user=postgres.mddbbhemdpdwwupyblsq sslmode=verify-full sslrootcert='$certificate' connect_timeout=15"
$sql=if ($SyntheticPlans) { 'docs/performance-database-fixture.sql' } else { 'docs/performance-database.sql' }
& psql -X -W --quiet --pset=pager=off --set=ON_ERROR_STOP=1 --set=VERBOSITY=terse --dbname $connection --file $sql --output $output
if ($LASTEXITCODE -ne 0) { throw 'Isolated database diagnostic failed' }
Write-Host "Read-only diagnostic evidence: $output"
