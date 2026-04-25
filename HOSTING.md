# Wedding Album Hosting (Free Stack)

This project can be hosted for free using:

- Frontend: Cloudflare Pages
- API: Cloudflare Worker
- Reviewer state: Cloudflare D1
- Photo/manifest storage: Cloudflare R2

## 1) Build web previews + manifest

Install Pillow if needed:

```powershell
.\.venv\Scripts\python.exe -m pip install pillow
```

Run preview prep (example):

```powershell
.\.venv\Scripts\python.exe .\prepare_web_previews.py `
  --source-root "C:\Users\shive\Downloads\Wedding Photos" `
  --output-root ".\web_previews" `
  --manifest ".\review_manifest.json" `
  --image-base-url "https://<public-r2-domain>/photos" `
  --max-size 1800 `
  --quality 78
```

This creates:

- `web_previews/` (compressed files for online review)
- `review_manifest.json` (metadata used to initialize reviewer sessions)

Current local run result (already generated):
- about `1983` preview records
- about `0.554 GB` review preview size

If your final R2 public domain changes, rewrite manifest URLs:

```powershell
.\.venv\Scripts\python.exe .\set_manifest_base_url.py `
  --manifest ".\review_manifest.json" `
  --new-base-url "https://<public-r2-domain>/photos"
```

## 2) Upload to R2

Upload:

- `review_manifest.json` to R2 key `review_manifest.json`
- all `web_previews/**` to a public prefix (for example `photos/...`)

Every item in `review_manifest.json` already includes `image_url`.

## 3) Create D1 database

From `cloudflare/`:

```powershell
wrangler d1 create wedding_album_db
```

Update `cloudflare/wrangler.toml` with the real `database_id`.

Apply schema:

```powershell
wrangler d1 execute wedding_album_db --file .\schema.sql
```

## 4) Deploy Worker API

From `cloudflare/`:

```powershell
wrangler deploy
```

Or use helper:

```powershell
.\deploy_helper.ps1
```

### Security secrets (recommended)

Set shared review passcode (required by all `/api/*` routes except `/api/health`):

```powershell
wrangler secret put REVIEW_PASSCODE
```

Set admin secret (required for dangerous routes):
- `/api/finalize-review`
- `/api/restore-backup`
- `/api/backup`

```powershell
wrangler secret put ADMIN_SECRET
```

Then redeploy:

```powershell
wrangler deploy
```

Your API base will be:

`https://<worker-name>.<your-subdomain>.workers.dev/api`

## 5) Deploy Frontend on Pages

In repo root, set environment variable for production build:

```text
VITE_API_BASE=https://<worker-domain>/api
```

Build command:

```text
npm run build
```

Output directory:

```text
dist
```

## 6) How login works

Users enter a name in the app. That name is the reviewer key used by API routes:

- each reviewer gets separate items/progress/sequence state
- no password is required (simple shared-review workflow)

## 7) Local mode still works

Use:

```powershell
.\.venv\Scripts\python.exe backend_v2.py
```

and:

```powershell
& "C:\Program Files\nodejs\npm.cmd" run dev -- --host 127.0.0.1
```

`VITE_API_BASE` defaults to `http://127.0.0.1:5000`.

## 8) Cloudflare dashboard safe settings (manual)

These are dashboard-only actions and cannot be automated from this repo:

- Notifications:
  - Budget alerts at `$1`, `$3`, `$5`
  - Billable usage alerts for Workers and R2
- Security rules / Rate limiting:
  - `/api/save-progress`: `60 req/min/IP`, action `Managed Challenge`
  - `/api/save-review`: `60 req/min/IP`, action `Managed Challenge`
  - `/api/finalize-review`: `10 req/min/IP`, action `Block`
  - `/api/restore-backup`: `5 req/10 min/IP`, action `Block`
- Bot protection:
  - Enable Bot Fight Mode (if available)
- R2 hygiene:
  - keep only `web_previews` and `review_manifest.json` public
  - keep originals private/offline
