param(
  [int]$StartIndex = 500,
  [int]$ChunkSize = 250,
  [int]$TotalFiles = 1983,
  [int]$MaxRetriesPerChunk = 3
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Set-Location -LiteralPath $PSScriptRoot

$statusPath = Join-Path $PSScriptRoot "r2_sync_status.json"
$logPath = Join-Path $PSScriptRoot "r2_sync_background.log"

function Write-Status {
  param(
    [string]$State,
    [int]$CurrentIndex,
    [int]$ChunkEnd,
    [int]$Attempt,
    [string]$Message
  )
  $payload = [ordered]@{
    state = $State
    current_index = $CurrentIndex
    chunk_end = $ChunkEnd
    attempt = $Attempt
    chunk_size = $ChunkSize
    total_files = $TotalFiles
    updated_at_utc = (Get-Date).ToUniversalTime().ToString("o")
    message = $Message
    log_path = $logPath
  }
  $payload | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $statusPath -Encoding UTF8
}

"=== Background R2 sync started at $(Get-Date -Format s) ===" | Out-File -LiteralPath $logPath -Encoding utf8 -Append

for ($i = $StartIndex; $i -lt $TotalFiles; $i += $ChunkSize) {
  $remaining = $TotalFiles - $i
  $maxFiles = if ($remaining -lt $ChunkSize) { $remaining } else { $ChunkSize }
  $chunkEnd = $i + $maxFiles - 1
  $completed = $false

  for ($attempt = 1; $attempt -le $MaxRetriesPerChunk; $attempt++) {
    Write-Status -State "running" -CurrentIndex $i -ChunkEnd $chunkEnd -Attempt $attempt -Message "Uploading chunk $i..$chunkEnd"
    "[$(Get-Date -Format s)] chunk=$i..$chunkEnd attempt=$attempt" | Out-File -LiteralPath $logPath -Encoding utf8 -Append

    try {
      & .\upload_r2.ps1 -Remote -StartIndex $i -MaxFiles $maxFiles *>> $logPath
      if ($LASTEXITCODE -eq 0) {
        $completed = $true
        break
      }
      "[$(Get-Date -Format s)] non-zero exit code: $LASTEXITCODE" | Out-File -LiteralPath $logPath -Encoding utf8 -Append
    } catch {
      "[$(Get-Date -Format s)] error: $($_.Exception.Message)" | Out-File -LiteralPath $logPath -Encoding utf8 -Append
    }

    Start-Sleep -Seconds 5
  }

  if (-not $completed) {
    Write-Status -State "failed" -CurrentIndex $i -ChunkEnd $chunkEnd -Attempt $MaxRetriesPerChunk -Message "Chunk failed after retries"
    "=== Background R2 sync failed at $(Get-Date -Format s) ===" | Out-File -LiteralPath $logPath -Encoding utf8 -Append
    exit 1
  }
}

Write-Status -State "completed" -CurrentIndex $TotalFiles -ChunkEnd $TotalFiles -Attempt 1 -Message "All chunks complete"
"=== Background R2 sync completed at $(Get-Date -Format s) ===" | Out-File -LiteralPath $logPath -Encoding utf8 -Append
exit 0
