# Runs every linter, type check and test in Docker.
# The tests use their own copy of the app, "scg-test". Your files and accounts are not touched.
# -SaveMemory also writes the memory use to results\.
param([switch]$SaveMemory)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot)

# The project name is in every command, so "down -v" can never reach the real volumes.
$compose = "docker compose --progress quiet -p scg-test -f compose.yaml -f compose.test.yaml --profile check"
$demo = "docker compose --progress quiet -p scg-demo-test -f compose.demo.yaml --profile check"
$restored = $compose.Replace("-p scg-test ", "-p scg-restore-test ")
$backups = Join-Path $env:TEMP "scg-test-backup"
$app = "web", "backend", "auth", "activity", "db", "node1", "node2", "node3", "node4", "node5"
$failed = @()

function Invoke-Compose { cmd /c "$compose $args" }

function Invoke-Check([string]$Name, [scriptblock]$Command) {
    Write-Host "`n== $Name" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) { $script:failed += $Name }
}

function Invoke-Setup([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "This step failed: $Command" }
}

function Invoke-BrowserTest([string]$Name, [string]$Tag) {
    Invoke-Check $Name { Invoke-Compose run --rm --no-deps browser-check npx playwright test nodes pages warnings migrated --grep "@$Tag" }
}

try {
    Invoke-Setup { Invoke-Compose build }
    Invoke-Setup { Invoke-Compose down -v }

    Invoke-Check "the page shows the saved test results" {
        $saved, $shown = Get-FileHash results\activity-second-test.json, frontend\src\activityResults.json
        $global:LASTEXITCODE = [int]($saved.Hash -ne $shown.Hash)
    }
    foreach ($service in "storage-node-check", "auth-check", "frontend-check", "crypto-browser-check") {
        Invoke-Check $service { Invoke-Compose run --rm --no-deps $service }
    }

    # Any free port, so a demo that is already running is not disturbed.
    $env:DEMO_PORT = "0"
    $env:DEMO_IMAGE = "scg-test/demo"
    Invoke-Setup { cmd /c "$demo up -d --build --wait demo" }
    Invoke-Check "browser: the demo for GitHub Pages" { cmd /c "$demo run --rm --build --no-deps demo-check" }
    Invoke-Check "the real website holds no demo code" {
        # grep answers 1 if it finds nothing.
        cmd /c "$compose run --rm --no-deps --entrypoint grep web -rlE ""demo.invalid|guardian-demo|Demo@Cloud|online demo|Demo version"" /usr/share/nginx/html"
        $global:LASTEXITCODE = [int]($LASTEXITCODE -ne 1)
    }

    Invoke-Setup { Invoke-Compose up -d --wait @app }
    $env:ADMIN_INVITE = Invoke-Compose exec -T backend python -m app.cli invite-admin | Select-Object -Last 1
    Invoke-Check "browser: full flow" { Invoke-Compose run --rm --no-deps browser-check npx playwright test csp flow folders limit motion pages personal recovery roles story --grep-invert "@" }

    Invoke-Setup { Invoke-Compose stop node2 }
    Invoke-BrowserTest "browser: one node down" "one-down"
    Invoke-Setup { Invoke-Compose stop node4 }
    Invoke-BrowserTest "browser: two nodes down" "two-down"
    Invoke-Setup { Invoke-Compose up -d --wait @app }

    Invoke-Setup { cmd /c "$compose exec -T node1 python - < tests\change_pieces.py" }
    Invoke-BrowserTest "browser: changed pieces on node1" "changed"
    Invoke-Check "repair" { Invoke-Compose exec -T backend python -m app.cli repair }
    Invoke-Setup { Invoke-Compose stop node3 node4 }
    Invoke-BrowserTest "browser: node1 and node2 are needed after the repair" "repaired"
    Invoke-Setup { Invoke-Compose up -d --wait @app }

    # Not directly after the full flow, which uses up the login limit of that minute.
    Invoke-BrowserTest "browser: some days of activity" "history"
    Invoke-Setup { cmd /c "$compose exec -T db psql -q -U postgres guardian -v names=wanda,walter,wilma,winnie < tests\move_activity.sql" }
    Invoke-Setup { Invoke-Compose restart activity }
    Invoke-Setup { Invoke-Compose up -d --wait @app }
    Invoke-BrowserTest "browser: activity warnings" "warnings"
    Invoke-Check "activity-check" { Invoke-Compose run --rm --no-deps activity-check }
    Invoke-Check "activity service: network and secrets" { cmd /c "$compose exec -T activity python - < tests\check_activity_service.py" }
    Invoke-Setup { Invoke-Compose stop activity }
    # The page calls the service stopped after five minutes. This does not wait for them.
    Invoke-Setup { Invoke-Compose exec -T db psql -q -U postgres guardian -c '"UPDATE activity_service SET checked_at = now() - interval ''6 minutes''"' }
    Invoke-BrowserTest "browser: activity service stopped" "activity-down"
    Invoke-Setup { Invoke-Compose up -d --wait @app }

    # After the warnings, because so many downloads rightly cause one more.
    Invoke-BrowserTest "browser: ten uploads and downloads at once" "load"
    Invoke-BrowserTest "browser: 400 MiB file" "large"

    Write-Host "`n== memory" -ForegroundColor Cyan
    $memory = foreach ($service in $app) {
        $peak, $limit = Invoke-Compose exec -T $service cat /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.max
        $events = Invoke-Compose exec -T $service cat /sys/fs/cgroup/memory.events
        if ($events -notcontains "oom_kill 0") { $failed += "$service ran out of memory" }
        "{0,-8} peak {1,4} MiB of {2,4} MiB" -f $service, [math]::Ceiling($peak / 1MB), ($limit / 1MB)
    }
    $memory += "browser  peak {0,4} MiB" -f [math]::Ceiling((Invoke-Compose run --rm --no-deps browser-check cat /state/browser-peak) / 1MB)
    $memory
    if ($SaveMemory) {
        New-Item -ItemType Directory -Force results | Out-Null
        @("Peak memory of each container after the tests, including one 400 MiB upload and download,",
          "and ten smaller uploads and downloads at the same time.",
          "It includes the file cache, which Linux gives back when a program needs memory.",
          "Date: $(Get-Date -Format yyyy-MM-dd)", "") + $memory | Out-File results\memory-400-mib.txt -Encoding ascii
    }

    # cmd passes bytes through unchanged. A PowerShell pipe could change their encoding.
    Invoke-Check "no secrets in the database, logs and nodes" {
        cmd /c "($compose exec -T db pg_dump -U postgres guardian & $compose logs --no-color) | $compose run --rm -T --no-deps leak-check"
    }
    foreach ($node in 1..5 | ForEach-Object { "node$_" }) {
        Invoke-Check "$node secrets" { cmd /c "$compose exec -T $node python - < tests\check_node_secrets.py" }
    }

    # The backup needs a stopped app. The restored copy gets the passwords of the test accounts.
    # "down" also frees its networks. Docker has room for only about 30 on one computer.
    Invoke-Setup { Invoke-Compose down }
    Invoke-Setup { powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup.ps1 -Folder $backups -Project scg-test }
    Invoke-Setup { powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore.ps1 -File (Get-ChildItem $backups\*.tar).FullName -Project scg-restore-test }
    Invoke-Setup { cmd /c "$restored up -d --wait $app" }
    Invoke-Check "browser: a copy restored from a backup" {
        cmd /c "$restored run --rm --no-deps -v scg-test_test-state:/state browser-check npx playwright test nodes --grep ""@restored"""
    }
    Invoke-Setup { cmd /c "$restored down -v" }
    Invoke-Setup { Invoke-Compose up -d --wait @app }

    # Back to the tables without personal details and forward again, as for an older installation.
    Invoke-Setup { Invoke-Compose stop backend }
    Invoke-Setup { Invoke-Compose run --rm migrate alembic downgrade 0005 }
    Invoke-Setup { Invoke-Compose run --rm migrate alembic upgrade head }
    Invoke-Setup { Invoke-Compose up -d --wait @app }
    Invoke-BrowserTest "browser: accounts from before the personal details" "migrated"

    # Last, because these tests leave broken files behind.
    Invoke-Check "backend-check" { Invoke-Compose run --rm --no-deps backend-check }
}
finally {
    Invoke-Compose down -v
    cmd /c "$demo down -v"
    cmd /c "$restored down -v"
    if (Test-Path $backups) { Remove-Item -Recurse -Force $backups }
}

if ($failed) {
    Write-Host "`nFAILED: $($failed -join ', ')" -ForegroundColor Red
    exit 1
}
Write-Host "`nAll checks passed." -ForegroundColor Green
