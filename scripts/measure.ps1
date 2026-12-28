# Measures the speed of the app in a separate copy, "scg-speed". Your files and accounts are not
# touched. It takes a while, and nothing else heavy should run at the same time.
# The results go to results\performance.json.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot)

$compose = "docker compose --progress quiet -p scg-speed -f compose.yaml -f compose.speed.yaml --profile check"
$app = "web", "backend", "auth", "activity", "db", "node1", "node2", "node3", "node4", "node5"

function Invoke-Compose { cmd /c "$compose $args" }

function Invoke-Step([scriptblock]$Command) {
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "This step failed: $Command" }
}

function Invoke-Speed([string]$Tag, [string]$Label = "none") {
    Write-Host "`n== $Tag $Label" -ForegroundColor Cyan
    Invoke-Step { Invoke-Compose run --rm -T --no-deps -e "`"LABEL=$Label`"" browser-check npx playwright test speed --grep "@$Tag\b" }
}

try {
    Invoke-Step { Invoke-Compose build web backend auth activity node1 migrate browser-check }
    Invoke-Step { Invoke-Compose down -v }
    # What the other programs in Docker use, before anything starts.
    $others = @(docker stats --no-stream --format "{{.CPUPerc}}" | ForEach-Object { [double]$_.TrimEnd("%") })
    Invoke-Step { Invoke-Compose up -d --wait @app }
    $env:ADMIN_INVITE = Invoke-Compose exec -T backend python -m app.cli invite-admin | Select-Object -Last 1

    Invoke-Speed "setup"
    Invoke-Speed "sizes"
    Invoke-Speed "users"

    Invoke-Speed "keep"
    Invoke-Speed "kept" "100 MiB, all nodes up, before"
    # These hold the parts of the data itself, so every chunk has to be calculated again.
    Invoke-Step { Invoke-Compose stop node1 node2 }
    Invoke-Speed "kept" "100 MiB, node1 and node2 down"
    Invoke-Step { Invoke-Compose up -d --wait @app }
    Invoke-Speed "kept" "100 MiB, all nodes up, after"

    Invoke-Speed "fill"
    Write-Host "`n== repair" -ForegroundColor Cyan
    $repairs = foreach ($run in 1..5) {
        Invoke-Step { Invoke-Compose exec -T node3 find /data -type f -delete }
        $output = Invoke-Compose exec -T backend sh -c '"date +%s%N; python -m app.cli repair; echo exit $?; date +%s%N"'
        $output | Write-Host
        $times = @($output -match "^\d{19}$")
        [pscustomobject]@{
            milliseconds = [math]::Round(([long]$times[1] - [long]$times[0]) / 1e6)
            repaired = [int]("$($output -match 'Pieces repaired')" -replace "\D")
            exit_code = [int]("$($output -match '^exit')" -replace "\D")
        }
    }
    # Shows that the repaired node is really used again.
    Invoke-Step { Invoke-Compose stop node1 node2 }
    Invoke-Speed "kept" "100 MiB, after the repair, node1 and node2 down"

    $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
    $system = Get-CimInstance Win32_ComputerSystem
    $windows = Get-CimInstance Win32_OperatingSystem
    $disk = Get-PhysicalDisk | Select-Object -First 1
    $measured = Invoke-Compose run --rm -T --no-deps browser-check cat /state/speed.json
    $commit = git rev-parse --short HEAD
    $about = [ordered]@{
        date = Get-Date -Format yyyy-MM-dd
        commit = $commit
        processor = $cpu.Name.Trim()
        processor_threads = $cpu.NumberOfLogicalProcessors
        memory_gib = [math]::Round($system.TotalPhysicalMemory / 1GB, 1)
        disk = "$($disk.MediaType) $($disk.BusType)"
        windows = "$($windows.Caption) $($windows.Version)"
        docker = docker version --format "{{.Server.Version}}"
        docker_memory_gib = [math]::Round([long](docker info --format "{{.MemTotal}}") / 1GB, 1)
        other_containers = $others.Count
        other_containers_cpu_percent_of_one_core = [math]::Round(($others | Measure-Object -Sum).Sum, 1)
    }
    # Joined as text, because Windows PowerShell changes nested lists when it converts them.
    $json = @"
{
"note": "Everything ran on one computer, also the browsers and all five nodes. There is no real network between them. Times are in milliseconds.",
"about": $($about | ConvertTo-Json),
"measured": $($measured -join "`n"),
"repair_of_node3_with_500_MiB_of_files": $(ConvertTo-Json @($repairs))
}
"@
    [IO.File]::WriteAllText("$PWD\results\performance.json", $json.Replace("`r`n", "`n") + "`n")
    Write-Host "`nSaved in results\performance.json" -ForegroundColor Green
}
finally {
    Invoke-Compose down -v
}
