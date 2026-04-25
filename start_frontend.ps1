Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

$npmPath = "C:\Program Files\nodejs\npm.cmd"
if (-not (Test-Path -LiteralPath $npmPath)) {
  throw "npm not found at $npmPath. Install Node.js (LTS) and try again."
}

& $npmPath run dev -- --host 127.0.0.1
