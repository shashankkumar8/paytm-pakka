$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot

Write-Host "Building Frontend Production Bundle (frontend/dist)..." -ForegroundColor Cyan
Set-Location "$Root\frontend"
if (-not (Test-Path "node_modules")) {
  npm install
}
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Running Backend Pytest Suite..." -ForegroundColor Cyan
Set-Location "$Root\backend"
if (-not (Test-Path ".venv")) {
  python -m venv .venv
  .\.venv\Scripts\pip.exe install -r requirements.txt
}
.\.venv\Scripts\pytest.exe -v
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "Starting Unified Single-Origin Production Server on http://127.0.0.1:8000 ..." -ForegroundColor Green
$env:PAKKA_STATIC_DIR = "$Root\frontend\dist"
$env:PAKKA_ALLOWED_ORIGINS = "http://127.0.0.1:8000,http://localhost:8000"
.\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000
