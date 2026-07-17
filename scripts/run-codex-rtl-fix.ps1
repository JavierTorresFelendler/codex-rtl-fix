param(
  [switch]$Apply,
  [switch]$DryRun,
  [switch]$Restore,
  [switch]$Status,
  [string]$Asar
)

$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "fix-codex-rtl.js"
if (-not (Test-Path -LiteralPath $scriptPath)) {
  throw "Missing fix-codex-rtl.js next to this PowerShell script."
}

$node = $null
$codexBin = Join-Path $env:LOCALAPPDATA "OpenAI\Codex\bin"
if (Test-Path -LiteralPath $codexBin) {
  $node = Get-ChildItem -LiteralPath $codexBin -Recurse -Filter "node.exe" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}

if (-not $node) {
  $nodeCommand = Get-Command "node.exe" -ErrorAction SilentlyContinue
  if ($nodeCommand) {
    $node = $nodeCommand.Source
  }
}

if (-not $node) {
  throw "Could not find node.exe. Install Node.js or keep Codex installed so its bundled node.exe is available."
}

if (-not $Asar) {
  $codexProcesses = Get-Process -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessName -match '^(chatgpt|codex)$' -and $_.Path }

  foreach ($codexProcess in $codexProcesses) {
    $processDir = Split-Path -Parent $codexProcess.Path
    $candidates = @(
      (Join-Path $processDir "resources\app.asar"),
      (Join-Path $processDir "app.asar")
    )

    foreach ($candidate in $candidates) {
      if (Test-Path -LiteralPath $candidate) {
        $Asar = $candidate
        break
      }
    }

    if ($Asar) {
      break
    }
  }
}

$modeCount = @($Apply, $DryRun, $Restore, $Status).Where({ $_ }).Count
if ($modeCount -gt 1) {
  throw "Choose only one mode: -DryRun, -Apply, -Status, or -Restore."
}

$argsList = @($scriptPath)
if ($Apply) {
  $argsList += "--apply"
} elseif ($Restore) {
  $argsList += "--restore"
} elseif ($Status) {
  $argsList += "--status"
} else {
  $argsList += "--dry-run"
}

if ($Asar) {
  $argsList += "--asar"
  $argsList += $Asar
}

& $node @argsList
exit $LASTEXITCODE
