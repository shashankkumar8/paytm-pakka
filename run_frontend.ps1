$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\frontend"

if (-not (Test-Path "node_modules")) {
    Write-Host "Installing frontend packages (React + Tailwind + Noble Ed25519)..." -ForegroundColor Cyan
    npm install
}

Write-Host "Starting local Vite dev server on http://localhost:5173 ..." -ForegroundColor Green
npm run dev
