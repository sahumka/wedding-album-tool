# Wedding Album Tool

Local-first photo curation tool for building a wedding album shortlist with a fast review UI, sequencing support, and export files for photographers.

## What It Does

- Builds review candidates from source photos
- Hosts a local review API (`Flask`)
- Runs a React/Vite review interface
- Supports reviewer state, progress save/restore, and final sequencing
- Exports approved selections as `.txt` and `.csv`
- Includes optional Cloudflare deployment path for remote review

## Tech Stack

- Python (`Flask`, `Pillow`, `numpy`, optional CV/ML packages)
- React + Vite frontend
- Optional Cloudflare Workers + D1 + R2

## Project Layout

- `smart_album_engine_v2.py` - candidate generation and sequencing
- `backend_v2.py` - local API for review UI and exports
- `App_v2.jsx` - main UI
- `src/main.jsx` - Vite entrypoint
- `prepare_web_previews.py` - preview image + manifest generation
- `cloudflare/` - optional remote API deployment files

## Local Setup

1. Python environment:

```bash
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
```

2. Frontend dependencies:

```bash
npm install
```

3. Local env:

```bash
copy .env.example .env
```

4. Start app (recommended):

```bash
.\start_wedding_album_tool.cmd
```

Then open: `http://127.0.0.1:5173`

## Usage

1. Build or refresh candidates as needed.
2. Review and classify images in the UI.
3. Finalize sequence.
4. Export:
   - `/approved-list.txt`
   - `/approved-list.csv`

## Privacy and Safe Publishing

- Do **not** commit personal photos or private album exports.
- Do **not** commit generated review state files or logs.
- Keep secrets in environment/config files only.
- `.gitignore` is configured to exclude local runtime artifacts.

## Optional Hosting

See `HOSTING.md` for Cloudflare Pages/Workers deployment steps.
