# Installation Guide

## Local development (Windows PowerShell)

Requirements: Python 3.12+, Node.js/npm, and network access to public Binance market-data
endpoints.

1. Prepare backend:

   ```powershell
   Set-Location backend
   python -m venv .venv
   .venv\Scripts\Activate.ps1
   python -m pip install --upgrade pip
   pip install -e ".[dev]"
   Copy-Item ..\.env.example ..\.env
   ```

2. Set `JWT_SECRET` in the root `.env` to a persistent random value generated with:

   ```powershell
   python -c "import secrets; print(secrets.token_urlsafe(48))"
   ```

   Keep the value private. SQLite is the local default; paper fills are simulated only.

3. Start the API:

   ```powershell
   uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
   ```

4. In a separate terminal, install and start the frontend:

   ```powershell
   Set-Location frontend
   npm install
   npm run dev
   ```

5. Open `http://127.0.0.1:5173`. Check API liveness at
   `http://127.0.0.1:8000/api/v1/health`, readiness at `/api/v1/ready`, and interactive API docs
   at `/docs`.

## Staging

Use the TLS-enabled Docker Compose template documented in [Deployment](DEPLOYMENT.md), on an
authorized Linux staging host. Docker is not required for local development and was unavailable
during the Milestone 8 audit, so the container build has not been validated here.

## Trading safety

The application currently supports paper trading only. There is no Binance Testnet order adapter
or live exchange order path. Do not enter exchange credentials or enable live trading.
