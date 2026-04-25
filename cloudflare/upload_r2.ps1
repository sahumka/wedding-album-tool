param(
  [string]$Bucket = "wedding-photo-reviews",
  [string]$ManifestPath = "..\review_manifest.json",
  [string]$PreviewsPath = "..\web_previews",
  [string]$Prefix = "photos",
  [switch]$Remote,
  [int]$StartIndex = 0,
  [int]$MaxFiles = 0
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

$node = "C:\Program Files\nodejs\node.exe"
$defaultWrangler = Join-Path $PSScriptRoot "..\node_modules\wrangler\bin\wrangler.js"
$fallbackWrangler = "C:\Users\shive\Python Projects\wedding-album-tool\node_modules\wrangler\bin\wrangler.js"
if (Test-Path -LiteralPath $defaultWrangler) {
  $wranglerJs = (Resolve-Path -LiteralPath $defaultWrangler).Path
} elseif (Test-Path -LiteralPath $fallbackWrangler) {
  $wranglerJs = (Resolve-Path -LiteralPath $fallbackWrangler).Path
} else {
  throw "Could not find wrangler.js. Checked: $defaultWrangler and $fallbackWrangler"
}

function Invoke-Wrangler {
  param([string[]]$WranglerArgs)
  & $node $wranglerJs @WranglerArgs
}
$manifest = (Resolve-Path -LiteralPath $ManifestPath).Path
$previewsRoot = (Resolve-Path -LiteralPath $PreviewsPath).Path

if (-not (Test-Path -LiteralPath $manifest)) {
  throw "Manifest not found: $manifest"
}
if (-not (Test-Path -LiteralPath $previewsRoot)) {
  throw "Preview folder not found: $previewsRoot"
}

Write-Host "Uploading manifest to R2 root key review_manifest.json ..."
if ($Remote) {
  Invoke-Wrangler @("r2", "object", "put", "$Bucket/review_manifest.json", "--remote", "--file", "$manifest")
} else {
  Invoke-Wrangler @("r2", "object", "put", "$Bucket/review_manifest.json", "--file", "$manifest")
}

Write-Host "Scanning preview files in $previewsRoot ..."
$files = Get-ChildItem -LiteralPath $previewsRoot -Recurse -File
if (-not $files) {
  throw "No preview files found in $previewsRoot"
}

$files = $files | Sort-Object FullName
if ($StartIndex -lt 0) { $StartIndex = 0 }
if ($StartIndex -ge $files.Count) {
  throw "StartIndex $StartIndex is out of range for $($files.Count) files."
}

if ($MaxFiles -gt 0) {
  $files = $files | Select-Object -Skip $StartIndex -First $MaxFiles
} else {
  $files = $files | Select-Object -Skip $StartIndex
}

$total = $files.Count
$i = 0
foreach ($file in $files) {
  $i += 1
  $relative = $file.FullName.Substring($previewsRoot.Length).TrimStart('\', '/')
  $relativePosix = ($relative -replace '\\', '/')
  $targetKey = "$Prefix/$relativePosix"
  Write-Host ("[{0}/{1}] {2}" -f $i, $total, $targetKey)
  if ($Remote) {
    Invoke-Wrangler @("r2", "object", "put", "$Bucket/$targetKey", "--remote", "--file", "$($file.FullName)")
  } else {
    Invoke-Wrangler @("r2", "object", "put", "$Bucket/$targetKey", "--file", "$($file.FullName)")
  }
}

Write-Host "Upload complete."
