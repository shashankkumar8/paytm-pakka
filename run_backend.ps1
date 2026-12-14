$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\backend"

if (-not (Test-Path ".venv")) {
    Write-Host "Creating Python virtual environment..." -ForegroundColor Cyan
    python -m venv .venv
}

.\.venv\Scripts\Activate.ps1
Write-Host "Installing Python dependencies..." -ForegroundColor Cyan
pip install -r requirements.txt

Write-Host "Training & exporting verified ONNX model + 10-bin PSI quantiles..." -ForegroundColor Cyan
python scripts\train_export_onnx.py

Write-Host "Running 18-case adversarial pytest suite..." -ForegroundColor Cyan
pytest -v

Write-Host "Starting Paytm Pakka API on http://127.0.0.1:8000 ..." -ForegroundColor Green
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir app
