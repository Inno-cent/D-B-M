# Calls Travo's API directly (not through your app) to see whether the problem is on Travo's side.
# Reads TRAVO_API_KEY from your .env.local. The key is never printed or saved to the results file.

$envFile = Join-Path $PSScriptRoot '..\.env.local'
if (-not (Test-Path $envFile)) { $envFile = Join-Path $PSScriptRoot '.env.local' }
if (-not (Test-Path $envFile)) {
  Write-Host "Could not find .env.local. Put the travo-check folder inside your project folder (next to .env.local) and run again."
  exit 1
}

$key = $null
foreach ($line in Get-Content $envFile) {
  if ($line -match '^\s*TRAVO_API_KEY\s*=\s*(.*)$') { $key = $Matches[1].Trim().Trim('"').Trim("'") }
}
if (-not $key) { Write-Host "TRAVO_API_KEY was not found in $envFile"; exit 1 }

$results = Join-Path $PSScriptRoot 'travo-results.txt'
Set-Content -Path $results -Value ("Travo check - " + (Get-Date))

function Run-Test($title, $curlArgs) {
  Write-Host ""
  Write-Host "=== $title ===" -ForegroundColor Cyan
  $out = (& curl.exe @curlArgs 2>&1 | Out-String)
  Write-Host $out
  Add-Content -Path $results -Value ""
  Add-Content -Path $results -Value "=== $title ==="
  Add-Content -Path $results -Value $out
}

$fmt = "`nHTTP status: %{http_code}   time: %{time_total}s`n"
$auth = "Authorization: Bearer $key"

Run-Test "1. Address search" @(
  '-s', '-w', $fmt, '--max-time', '30',
  'https://app.travo.ng/v1/addresses/search?query=12%20Allen%20Avenue%20Ikeja&country=ng',
  '-H', $auth)

Run-Test "2. Quote, dropoff as text" @(
  '-s', '-w', $fmt, '--max-time', '30',
  '-X', 'POST', 'https://app.travo.ng/v1/quotes',
  '-H', $auth, '-H', 'Content-Type: application/json',
  '--data', ('@' + (Join-Path $PSScriptRoot 'body.json')))

Run-Test "3. Quote, dropoff as coordinates" @(
  '-s', '-w', $fmt, '--max-time', '30',
  '-X', 'POST', 'https://app.travo.ng/v1/quotes',
  '-H', $auth, '-H', 'Content-Type: application/json',
  '--data', ('@' + (Join-Path $PSScriptRoot 'body2.json')))

Write-Host ""
Write-Host "Done. The same output was saved to: $results" -ForegroundColor Green
Write-Host "Send me that file (or paste the output). Your key is not in it."
