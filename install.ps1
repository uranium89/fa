[CmdletBinding()]
param(
  [switch]$FromSource,
  [string]$Version = $env:FA_VERSION
)

$ErrorActionPreference = "Stop"

$Repo = if ($env:FA_REPO) { $env:FA_REPO } else { "uranium89/fa" }
$ReleaseBaseUrl = $env:FA_RELEASE_BASE_URL
$InstallDir = if ($env:FA_INSTALL_DIR) { $env:FA_INSTALL_DIR } else { Join-Path $env:USERPROFILE ".fa" }
$BinDir = if ($env:FA_BIN_DIR) { $env:FA_BIN_DIR } else { Join-Path $InstallDir "bin" }
$NodeVersion = if ($env:FA_NODE_VERSION) { $env:FA_NODE_VERSION } else { "22.19.0" }
$SkipPathUpdate = $env:FA_SKIP_PATH_UPDATE -eq "1"

function Test-NodeVersion([string]$RawVersion) {
  if (-not $RawVersion) { return $false }
  $clean = $RawVersion.Trim().TrimStart("v")
  $parts = $clean.Split(".")
  if ($parts.Length -lt 2) { return $false }
  $major = [int]$parts[0]
  $minor = [int]$parts[1]
  return ($major -gt 22) -or ($major -eq 22 -and $minor -ge 19)
}

function Ensure-Node {
  $sysNode = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($sysNode) {
    $ver = & $sysNode.Source -v 2>$null
    if (Test-NodeVersion $ver) {
      return $sysNode.Source
    }
  }

  $runtimeNode = Join-Path $InstallDir "runtime\node\node.exe"
  if (Test-Path $runtimeNode) {
    $rtVer = & $runtimeNode -v 2>$null
    if (Test-NodeVersion $rtVer) {
      return $runtimeNode
    }
  }

  $arch = if ([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq [System.Runtime.InteropServices.Architecture]::Arm64) { "arm64" } else { "x64" }
  $zipName = "node-v$NodeVersion-win-$arch.zip"
  $nodeUrl = "https://nodejs.org/dist/v$NodeVersion/$zipName"
  $tmpZip = Join-Path $TempDir $zipName
  $tmpExtract = Join-Path $TempDir "node-extract"

  Write-Host "Installing Node.js v$NodeVersion into $InstallDir\runtime\node..."
  Invoke-WebRequest -UseBasicParsing -Uri $nodeUrl -OutFile $tmpZip
  Expand-Archive -Path $tmpZip -DestinationPath $tmpExtract -Force

  $inner = Get-ChildItem -Path $tmpExtract -Directory | Select-Object -First 1
  if (-not $inner) { throw "Failed to extract Node.js archive." }

  $runtimeRoot = Join-Path $InstallDir "runtime"
  New-Item -ItemType Directory -Path $runtimeRoot -Force | Out-Null
  $targetNodeDir = Join-Path $runtimeRoot "node"
  if (Test-Path $targetNodeDir) { Remove-Item -Path $targetNodeDir -Recurse -Force }
  Move-Item -Path $inner.FullName -Destination $targetNodeDir
  return (Join-Path $targetNodeDir "node.exe")
}

function Resolve-LatestVersion {
  if ($Version) { return $Version.TrimStart("v") }
  try {
    $resp = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ "User-Agent" = "fa-installer" }
    if ($resp.tag_name) {
      return ([string]$resp.tag_name).TrimStart("v")
    }
  } catch {
    return $null
  }
  return $null
}

function Install-FromRelease([string]$Ver) {
  $baseUrl = if ($ReleaseBaseUrl) { $ReleaseBaseUrl.TrimEnd("/") } else { "https://github.com/$Repo/releases/download/v$Ver" }
  $zipName = "fa-v$Ver.zip"
  $zipPath = Join-Path $TempDir $zipName
  $sumsPath = Join-Path $TempDir "SHA256SUMS.txt"

  Write-Host "Downloading fa v$Ver..."
  Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/$zipName" -OutFile $zipPath
  Invoke-WebRequest -UseBasicParsing -Uri "$baseUrl/SHA256SUMS.txt" -OutFile $sumsPath

  $sumLine = Get-Content -Path $sumsPath | Where-Object { $_ -match "\s$([regex]::Escape($zipName))$" } | Select-Object -First 1
  if (-not $sumLine) { throw "Checksum entry for $zipName not found in SHA256SUMS.txt" }
  $expectedHash = ($sumLine -split "\s+")[0].ToLowerInvariant()
  $actualHash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualHash -ne $expectedHash) {
    throw "SHA-256 mismatch for $zipName (expected $expectedHash, got $actualHash)"
  }

  $extractDir = Join-Path $TempDir "fa-extract"
  Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
  $inner = Get-ChildItem -Path $extractDir -Directory | Select-Object -First 1
  if (-not $inner) { throw "Invalid release archive layout." }

  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  $appDir = Join-Path $InstallDir "app"
  if (Test-Path $appDir) { Remove-Item -Path $appDir -Recurse -Force }
  Move-Item -Path $inner.FullName -Destination $appDir
}

function Install-FromSource([string]$NodeBin) {
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw "git is required for source installation."
  }
  $env:PATH = "$(Split-Path -Parent $NodeBin);$env:PATH"
  $srcDir = Join-Path $TempDir "fa-src"
  Write-Host "Cloning https://github.com/$Repo.git (main)..."
  git clone --depth 1 "https://github.com/$Repo.git" $srcDir
  Push-Location $srcDir
  try {
    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
      pnpm install --frozen-lockfile --ignore-scripts
      pnpm run build
      pnpm prune --prod
    } elseif (Get-Command npm -ErrorAction SilentlyContinue) {
      npm install --ignore-scripts
      npm run build
      npm prune --omit=dev
    } else {
      throw "pnpm or npm is required to build from source."
    }

    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    $appStage = Join-Path $InstallDir "app.tmp"
    if (Test-Path $appStage) { Remove-Item -Path $appStage -Recurse -Force }
    New-Item -ItemType Directory -Path $appStage -Force | Out-Null
    foreach ($item in @("dist", "skills", "package.json", "README.md", "LICENSE", "node_modules")) {
      if (Test-Path $item) {
        Copy-Item -Path $item -Destination (Join-Path $appStage $item) -Recurse -Force
      }
    }
    $appDir = Join-Path $InstallDir "app"
    if (Test-Path $appDir) { Remove-Item -Path $appDir -Recurse -Force }
    Move-Item -Path $appStage -Destination $appDir
  } finally {
    Pop-Location
  }
}

function Update-UserPath {
  if ($SkipPathUpdate) { return }
  $current = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = if ($current) { $current -split ";" } else { @() }
  if ($parts -contains $BinDir) { return }
  $next = if ($current) { "$current;$BinDir" } else { $BinDir }
  [Environment]::SetEnvironmentVariable("Path", $next, "User")
  if (($env:PATH -split ";") -notcontains $BinDir) {
    $env:PATH = "$BinDir;$env:PATH"
  }
  Write-Host "Added $BinDir to User PATH. Open a new terminal if 'fa' is not immediately recognized."
}

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("fa-install-" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  $nodeBin = Ensure-Node
  if ($FromSource) {
    Install-FromSource $nodeBin
  } else {
    $resolvedVersion = if ($ReleaseBaseUrl -and $Version) { $Version.TrimStart("v") } else { Resolve-LatestVersion }
    if ($resolvedVersion) {
      Install-FromRelease $resolvedVersion
    } else {
      Write-Host "No GitHub release found for $Repo; falling back to building from main..."
      Install-FromSource $nodeBin
    }
  }

  New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
  $cliPath = Join-Path $InstallDir "app\dist\cli.js"

  $cmdPath = Join-Path $BinDir "fa.cmd"
  @"
@echo off
setlocal
if defined FA_NODE (set "NODE_EXE=%FA_NODE%") else (set "NODE_EXE=$nodeBin")
"%NODE_EXE%" "$cliPath" %*
"@ | Set-Content -Path $cmdPath -Encoding ASCII

  $ps1ShimPath = Join-Path $BinDir "fa.ps1"
  @"
`$nodeExe = if (`$env:FA_NODE) { `$env:FA_NODE } else { "$nodeBin" }
& `$nodeExe "$cliPath" @args
exit `$LASTEXITCODE
"@ | Set-Content -Path $ps1ShimPath -Encoding UTF8

  Update-UserPath
  Write-Host "Installed fa to $cmdPath"
  & $nodeBin $cliPath --version
} finally {
  if (Test-Path $TempDir) { Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue }
}
