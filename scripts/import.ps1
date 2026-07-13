$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$localPython = Join-Path $repo ".python\python.exe"
$python = if (Test-Path $localPython) { $localPython } else { (Get-Command python -ErrorAction Stop).Source }

Push-Location $repo
try {
  & $python scripts\import_trails.py @args
  if ($LASTEXITCODE -notin @(0, 1)) { exit $LASTEXITCODE }
  & $python scripts\build_catalog.py
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
