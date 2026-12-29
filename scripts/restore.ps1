# Brings back a file from backup.ps1. It never overwrites: it stops if the app still has data.
param(
    [Parameter(Mandatory)][string]$File,
    [string]$Project = "securecloud-guardian"
)

$ErrorActionPreference = "Stop"
$image = "postgres:18.7-trixie@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc"

$backup = Get-Item $File
$from = "$($backup.DirectoryName):/from:ro"
$volumes = @(docker run --rm --network none -v $from $image tar -tf "/from/$($backup.Name)" |
    ForEach-Object { ($_ -split "/")[1] } | Where-Object { $_ } | Sort-Object -Unique)
if ($LASTEXITCODE -ne 0 -or "db-data" -notin $volumes -or "node5-data" -notin $volumes) {
    throw "This is not a complete backup of the app."
}
$existing = docker volume ls -q | Where-Object { $_.StartsWith("${Project}_") }
if ($existing) {
    throw "'$Project' already has data, so nothing was changed: $($existing -join ', ')"
}

foreach ($volume in $volumes) {
    docker volume create --label "com.docker.compose.project=$Project" --label "com.docker.compose.volume=$volume" "${Project}_$volume" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "The volume $volume could not be made." }
}
$mounts = $volumes | ForEach-Object { "-v", "${Project}_${_}:/to/$_" }
docker run --rm --network none $mounts -v $from $image tar --numeric-owner -xpf "/from/$($backup.Name)" -C /to
if ($LASTEXITCODE -ne 0) { throw "The restore failed. Do not start the app with this data." }
"Restored $($volumes.Count) volumes. Start the app with: docker compose up --build -d --wait"
