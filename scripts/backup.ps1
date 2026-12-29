# Saves the database, the pieces of all five nodes and the secrets of the app in one file.
# They belong together: with one part missing or from another day, files or logins are lost.
# Stop the app first: docker compose down
param(
    [Parameter(Mandatory)][string]$Folder,
    [string]$Project = "securecloud-guardian"
)

$ErrorActionPreference = "Stop"
$image = "postgres:18.7-trixie@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc"
$needed = @("db-data", "db-secrets", "migrate-secrets", "backend-secrets", "auth-secrets") +
    (1..5 | ForEach-Object { "node$_-data", "node$_-secrets" })

if (docker ps -q --filter "label=com.docker.compose.project=$Project") {
    throw "The app is running. Stop it first with: docker compose down"
}
$volumes = @(docker volume ls -q --filter "label=com.docker.compose.project=$Project" |
    ForEach-Object { $_.Substring($Project.Length + 1) } |
    Where-Object { $_ -in $needed -or $_ -eq "activity-secrets" })
$missing = $needed | Where-Object { $_ -notin $volumes }
if ($missing) { throw "These volumes of '$Project' do not exist: $($missing -join ', ')" }

$Folder = (New-Item -ItemType Directory -Force $Folder).FullName
$name = "$Project-$(Get-Date -Format yyyy-MM-dd-HHmmss).tar"
$mounts = $volumes | ForEach-Object { "-v", "${Project}_${_}:/from/${_}:ro" }
# The file gets its final name only when it is complete and tar can read it again.
docker run --rm --network none $mounts -v "${Folder}:/to" $image sh -c "tar --numeric-owner -cf /to/$name.part -C /from . && tar -tf /to/$name.part > /dev/null && mv /to/$name.part /to/$name"
if ($LASTEXITCODE -ne 0) { throw "The backup failed. Do not use the file $name.part." }

$file = Get-Item (Join-Path $Folder $name)
"Saved {0} volumes in {1} ({2:N1} MB)" -f $volumes.Count, $file.FullName, ($file.Length / 1MB)
"It holds the secrets, and names, emails and phone numbers can be read in it. Keep it in a safe place."
