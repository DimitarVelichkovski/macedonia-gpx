$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$localPython = Join-Path $repo ".python\python.exe"
$python = if (Test-Path $localPython) { $localPython } else { (Get-Command python -ErrorAction Stop).Source }

Push-Location $repo
try {
  & $python scripts\import_trails.py @args
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
