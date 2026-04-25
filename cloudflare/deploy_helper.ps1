Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

Write-Host "Step 1: Authenticate Wrangler (if needed)"
& "..\node_modules\.bin\wrangler.cmd" whoami

Write-Host "`nStep 2: Create D1 database (run once)"
Write-Host "Command: wrangler d1 create wedding_album_db"

Write-Host "`nStep 3: Apply schema"
& "..\node_modules\.bin\wrangler.cmd" d1 execute wedding_album_db --file ".\schema.sql"

Write-Host "`nStep 4: Deploy worker"
& "..\node_modules\.bin\wrangler.cmd" deploy

Write-Host "`nDone. If deploy succeeds, set VITE_API_BASE in frontend to your Worker /api URL."
