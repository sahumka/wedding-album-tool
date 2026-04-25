Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

function Test-TcpPort {
  param(
    [Parameter(Mandatory = $true)][string]$HostName,
    [Parameter(Mandatory = $true)][int]$Port
  )
  try {
    $socket = New-Object System.Net.Sockets.TcpClient
    $task = $socket.ConnectAsync($HostName, $Port)
    if (-not $task.Wait(800)) {
      $socket.Dispose()
      return $false
    }
    $connected = $socket.Connected
    $socket.Dispose()
    return $connected
  } catch {
    return $false
  }
}

function Wait-ForPort {
  param(
    [Parameter(Mandatory = $true)][string]$HostName,
    [Parameter(Mandatory = $true)][int]$Port,
    [Parameter(Mandatory = $true)][int]$TimeoutSeconds,
    [Parameter(Mandatory = $true)][string]$ServiceName
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-TcpPort -HostName $HostName -Port $Port) {
      Write-Host "$ServiceName is up on $HostName`:$Port" -ForegroundColor Green
      return $true
    }
    Start-Sleep -Milliseconds 500
  }

  Write-Host "$ServiceName did not start within $TimeoutSeconds seconds." -ForegroundColor Yellow
  return $false
}

$pythonPath = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
$npmPath = "C:\Program Files\nodejs\npm.cmd"

if (-not (Test-Path -LiteralPath $pythonPath)) {
  throw "Missing backend Python runtime at $pythonPath. Create .venv and install dependencies first."
}

if (-not (Test-Path -LiteralPath $npmPath)) {
  throw "Missing npm at $npmPath. Install Node.js (LTS) and try again."
}

Write-Host "Launching backend (Flask) and frontend (Vite)..." -ForegroundColor Cyan

$backendCmd = "Set-Location -LiteralPath '$PSScriptRoot'; & '$PSScriptRoot\start_backend.ps1'"
$frontendCmd = "Set-Location -LiteralPath '$PSScriptRoot'; & '$PSScriptRoot\start_frontend.ps1'"

Start-Process powershell.exe -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $backendCmd | Out-Null
Start-Process powershell.exe -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-Command", $frontendCmd | Out-Null

$backendReady = Wait-ForPort -HostName "127.0.0.1" -Port 5000 -TimeoutSeconds 30 -ServiceName "Backend"
$frontendReady = Wait-ForPort -HostName "127.0.0.1" -Port 5173 -TimeoutSeconds 30 -ServiceName "Frontend"

if ($backendReady -and $frontendReady) {
  Write-Host ""
  Write-Host "Wedding Album Tool is running." -ForegroundColor Green
  Write-Host "Open: http://127.0.0.1:5173" -ForegroundColor Green
  exit 0
}

Write-Host ""
Write-Host "One or more services did not report ready. Check the two opened PowerShell windows for errors." -ForegroundColor Yellow
exit 1
