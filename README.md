# ColdGuard — Food Security & Cold Storage System

An interactive web dashboard and Python safety engine built from the starter cold-storage inventory script.

## How the System Works
1. **Record food**: Add food name, quantity, unit (`kg`, `boxes`, `liters`), expiry date (`YYYY-MM-DD`), storage temperature (`°C`), and cold storage unit.
2. **Check conditions**: Evaluates temperature against the safe `0–5°C` range and calculates days remaining until expiry.
3. **Calculate danger % & safety %**: Produces a `0–100%` risk score (and `100 - danger%` safety score) for every food item, every cold storage unit, and the overall inventory.
4. **Show & alert**: Displays a colour-coded dashboard (`Safe` green, `Warning` amber, `Critical/Danger` red), triggers a live **Web Audio API sound alarm** whenever unsafe conditions occur, and lets operators **Rescue** at-risk food batches to food banks before spoilage.

## Project Files
- [api/index.py](api/index.py) & [vercel.json](vercel.json) — Vercel serverless entrypoint & routing configuration
- [requirements.txt](requirements.txt) — Python dependencies for Vercel & local runs
- [app.py](app.py) — Flask web server & REST API (`/api/dashboard`, `/api/items`, `/api/units/<id>/temperature`, `/api/items/<id>/rescue`, `/api/state/sync`, `/api/demo/reset`)
- [safety.py](safety.py) — Core `0–5°C` temperature check, expiry countdown, and `0–100%` risk/safety scoring logic
- [cli.py](cli.py) — Terminal CLI sharing the same `safety.py` engine and `data/inventory.json` storage
- [templates/index.html](templates/index.html), [public/static/styles.css](public/static/styles.css), [public/static/app.js](public/static/app.js) — Colour-coded dashboard UI & Web Audio sound alarm

## Running Locally
```powershell
cd C:\Users\HP\.gemini\antigravity\scratch\cold-storage-system
python app.py
```
Then open `http://127.0.0.1:5000` in your browser.

To run the terminal CLI instead:
```powershell
python cli.py
```

## Deploying on Vercel
Import the GitHub repository in Vercel (`Add New -> Project`) and click **Deploy**. Vercel reads `requirements.txt`, `vercel.json`, `api/index.py`, and serves `public/static/*` from its CDN.
