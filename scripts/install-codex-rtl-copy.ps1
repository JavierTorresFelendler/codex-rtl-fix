param(
  [string]$Destination = "$env:LOCALAPPDATA\OpenAI\Codex-RTL\app",
  [string]$SourceAppDir,
  [switch]$DryRun,
  [switch]$Force,
  [switch]$Launch
)

$ErrorActionPreference = "Stop"

function Resolve-FullPath([string]$PathValue) {
  $executionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($PathValue)
}

function Get-DesktopAppExe([string]$Dir) {
  foreach ($name in @("ChatGPT.exe", "ChatGPT Classic.exe", "Codex.exe")) {
    $candidate = Join-Path $Dir $name
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }

  return $null
}

function Test-CodexAppDir([string]$Dir) {
  if (-not $Dir) {
    return $false
  }

  $asar = Join-Path $Dir "resources\app.asar"
  return (Test-Path -LiteralPath $asar) -and $null -ne (Get-DesktopAppExe $Dir)
}

function Test-IsSameOrChildPath([string]$ChildPath, [string]$ParentPath) {
  if (-not $ChildPath -or -not $ParentPath) {
    return $false
  }

  $child = Resolve-FullPath $ChildPath
  $parent = Resolve-FullPath $ParentPath
  return $child.Equals($parent, [System.StringComparison]::OrdinalIgnoreCase) -or
    $child.StartsWith("$parent\", [System.StringComparison]::OrdinalIgnoreCase)
}

function Find-CodexAppDir {
  if ($SourceAppDir) {
    $resolved = Resolve-FullPath $SourceAppDir
    if (-not (Test-CodexAppDir $resolved)) {
      throw "SourceAppDir is not a Codex app directory: $resolved"
    }
    return $resolved
  }

  $processes = Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessName -match '^(chatgpt|codex)$' -and $_.Path }

  foreach ($process in $processes) {
    $dir = Split-Path -Parent $process.Path
    $candidates = @(
      $dir,
      (Split-Path -Parent $dir)
    )

    foreach ($candidate in $candidates) {
      if (Test-IsSameOrChildPath $candidate $script:DestinationPath) {
        continue
      }

      if (Test-CodexAppDir $candidate) {
        return (Resolve-FullPath $candidate)
      }
    }
  }

  $appxPackages = @(
    Get-AppxPackage -Name "OpenAI.Codex" -ErrorAction SilentlyContinue
    Get-AppxPackage -Name "OpenAI.ChatGPT-Desktop" -ErrorAction SilentlyContinue
  ) | Sort-Object Version -Descending

  foreach ($package in $appxPackages) {
    $candidate = Join-Path $package.InstallLocation "app"
    if ((-not (Test-IsSameOrChildPath $candidate $script:DestinationPath)) -and (Test-CodexAppDir $candidate)) {
      return (Resolve-FullPath $candidate)
    }
  }

  $windowsApps = Join-Path $env:ProgramW6432 "WindowsApps"
  if (Test-Path -LiteralPath $windowsApps) {
    $apps = Get-ChildItem -LiteralPath $windowsApps -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^OpenAI\.(Codex|ChatGPT-Desktop)_' } |
      Sort-Object LastWriteTime -Descending

    foreach ($app in $apps) {
      $candidate = Join-Path $app.FullName "app"
      if (Test-CodexAppDir $candidate) {
        return (Resolve-FullPath $candidate)
      }
    }
  }

  throw "Could not find the installed ChatGPT/Codex app directory."
}

function Assert-SafeDestination([string]$DestinationPath) {
  $resolved = Resolve-FullPath $DestinationPath
  $allowedRoot = Resolve-FullPath (Join-Path $env:LOCALAPPDATA "OpenAI\Codex-RTL")

  if (-not $resolved.StartsWith($allowedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing to install outside $allowedRoot. Pass a destination inside that folder."
  }

  return $resolved
}

function Find-NodeExe {
  $codexBin = Join-Path $env:LOCALAPPDATA "OpenAI\Codex\bin"
  if (Test-Path -LiteralPath $codexBin) {
    $node = Get-ChildItem -LiteralPath $codexBin -Recurse -Filter "node.exe" -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending |
      Select-Object -First 1 -ExpandProperty FullName

    if ($node) {
      return $node
    }
  }

  $nodeCommand = Get-Command "node.exe" -ErrorAction SilentlyContinue
  if ($nodeCommand) {
    return $nodeCommand.Source
  }

  throw "Could not find node.exe. Keep Codex installed or install Node.js."
}

function Write-Launcher([string]$DestinationPath) {
  $launcherPath = Join-Path (Split-Path -Parent $DestinationPath) "Start-Codex-RTL.ps1"
  $cmdLauncherPath = Join-Path (Split-Path -Parent $DestinationPath) "Start-Codex-RTL.cmd"
  $exePath = Get-DesktopAppExe $DestinationPath
  if (-not $exePath) {
    throw "The copied ChatGPT/Codex app has no supported desktop executable."
  }
  $exeDirectory = Split-Path -Parent $exePath
  $userDataPath = Join-Path (Split-Path -Parent $DestinationPath) "UserData"

  $launcher = @"
`$ErrorActionPreference = "Stop"
`$env:CODEX_ELECTRON_USER_DATA_PATH = "$userDataPath"
Start-Process -FilePath "$exePath" -WorkingDirectory "$exeDirectory"
"@

  Set-Content -LiteralPath $launcherPath -Value $launcher -Encoding UTF8

  $cmdLauncher = @"
@echo off
powershell -ExecutionPolicy Bypass -File "%~dp0Start-Codex-RTL.ps1"
"@

  Set-Content -LiteralPath $cmdLauncherPath -Value $cmdLauncher -Encoding ASCII
  return @{
    PowerShell = $launcherPath
    Cmd = $cmdLauncherPath
  }
}

$destinationPath = Assert-SafeDestination $Destination
$script:DestinationPath = $destinationPath
$source = Find-CodexAppDir
$sourceAsar = Join-Path $source "resources\app.asar"
$destinationAsar = Join-Path $destinationPath "resources\app.asar"
$fixScript = Join-Path $PSScriptRoot "fix-codex-rtl.js"
$node = Find-NodeExe

Write-Host "Source ChatGPT/Codex app: $source"
Write-Host "RTL copy target:  $destinationPath"
Write-Host "Source app.asar:  $sourceAsar"

if ($DryRun) {
  Write-Host "[DRY] Would copy the desktop app to the target folder, patch app.asar, and create a launcher."
  exit 0
}

if ($Force -and (Test-Path -LiteralPath $destinationPath)) {
  $root = Assert-SafeDestination $destinationPath
  Write-Host "[DEL] Removing existing RTL copy: $root"
  Remove-Item -LiteralPath $root -Recurse -Force
}

New-Item -ItemType Directory -Force -Path $destinationPath | Out-Null

Write-Host "[COPY] Copying ChatGPT/Codex app files. This can take a few minutes."
$robocopyArgs = @(
  $source,
  $destinationPath,
  "/E",
  "/COPY:DAT",
  "/DCOPY:DAT",
  "/R:1",
  "/W:1",
  "/NFL",
  "/NDL",
  "/NP"
)

& robocopy @robocopyArgs | Out-Host
$robocopyExit = $LASTEXITCODE
if ($robocopyExit -ge 8) {
  throw "robocopy failed with exit code $robocopyExit"
}

if (-not (Test-Path -LiteralPath $destinationAsar)) {
  throw "Copied app.asar was not found at $destinationAsar"
}

Write-Host "[PATCH] Injecting RTL fix into copied app.asar."
& $node $fixScript --apply --asar $destinationAsar
if ($LASTEXITCODE -ne 0) {
  throw "RTL patch failed."
}

$launcherPaths = Write-Launcher $destinationPath
Write-Host "[OK] Patched ChatGPT/Codex copy is ready."
Write-Host "PowerShell launcher: $($launcherPaths.PowerShell)"
Write-Host "Double-click launcher: $($launcherPaths.Cmd)"

if ($Launch) {
  Write-Host "[RUN] Starting patched Codex copy."
  powershell -ExecutionPolicy Bypass -File $launcherPaths.PowerShell
}
