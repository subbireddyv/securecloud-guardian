# Runs every linter, type check and test in Docker. The app must be running.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot)

$failed = @()

function Invoke-Check([string]$Name, [scriptblock]$Command) {
    Write-Host "`n== $Name" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) { $script:failed += $Name }
}

$services = "backend-check", "storage-node-check", "auth-check", "frontend-check", "crypto-browser-check", "browser-check"
docker compose --progress quiet --profile check build @services
if ($LASTEXITCODE -ne 0) { throw "The test images did not build." }

foreach ($service in $services) {
    Invoke-Check $service { docker compose --progress quiet run --rm --no-deps $service }
}
foreach ($node in 1..5 | ForEach-Object { "node$_" }) {
    # cmd passes the file through unchanged. A PowerShell pipe could change its encoding.
    Invoke-Check "$node secrets" { cmd /c "docker compose exec -T $node python - < tests\check_node_secrets.py" }
}

if ($failed) {
    Write-Host "`nFAILED: $($failed -join ', ')" -ForegroundColor Red
    exit 1
}
Write-Host "`nAll checks passed." -ForegroundColor Green
