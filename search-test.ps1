param(
    [Parameter(Mandatory = $true)]
    [string]$Keyword,

    [Parameter(Mandatory = $true)]
    [string]$Domain,

    [ValidateRange(1,100)]
    [int]$MaxPages = 10,

    [string]$Language = "tr",

    [string]$Country = "TR",

    [switch]$IncludeSubdomains,

    [int]$TimeoutSeconds = 120
)

$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot

$baseUrl = "http://127.0.0.1:3000"

$apiKey = & node -e "process.stdout.write(require('./src/config/server.config').apiKey)"

if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($apiKey)) {
    throw "API key could not be loaded."
}

$headers = @{
    "x-api-key" = $apiKey
}

$timer = [System.Diagnostics.Stopwatch]::StartNew()

try {

    Write-Host ""
    Write-Host "=== SEO RANK TRACKER ===" -ForegroundColor Cyan
    Write-Host "Keyword   : $Keyword"
    Write-Host "Domain    : $Domain"
    Write-Host "Max Pages : $MaxPages"
    Write-Host "Language  : $Language"
    Write-Host "Country   : $Country"
    Write-Host ""

    # BROWSER STATUS

    $browserStatus = Invoke-RestMethod `
        -Uri "$baseUrl/api/browsers/status" `
        -Method Get `
        -Headers $headers `
        -TimeoutSec 15

    if ($browserStatus.data.pool.available -lt 1) {

        if ($browserStatus.data.pool.remainingCapacity -lt 1) {
            throw "No available browser."
        }

        Write-Host "Starting browser..." -ForegroundColor Yellow

        $browser = Invoke-RestMethod `
            -Uri "$baseUrl/api/browsers/start" `
            -Method Post `
            -Headers $headers `
            -ContentType "application/json" `
            -Body '{}' `
            -TimeoutSec 90

        Write-Host "Browser started." -ForegroundColor Green

    } else {

        Write-Host "Browser ready." -ForegroundColor Green
    }

    # SEARCH REQUEST

    $body = @{
        keyword = $Keyword
        targetDomain = $Domain
        maxPages = $MaxPages
        language = $Language
        country = $Country
        includeSubdomains = $IncludeSubdomains.IsPresent
    } | ConvertTo-Json

    $submission = Invoke-RestMethod `
        -Uri "$baseUrl/api/search" `
        -Method Post `
        -Headers $headers `
        -ContentType "application/json; charset=utf-8" `
        -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) `
        -TimeoutSec 15

    $jobId = $submission.data.id

    if ([string]::IsNullOrWhiteSpace($jobId)) {
        throw "Job ID could not be received."
    }

    Write-Host "Job ID: $jobId"

    # RUN QUEUE

    $queue = Invoke-RestMethod `
        -Uri "$baseUrl/api/queue/run" `
        -Method Post `
        -Headers $headers `
        -ContentType "application/json" `
        -Body '{}' `
        -TimeoutSec 15

    Write-Host "Search task started." -ForegroundColor Yellow

    # WAIT FOR RESULT

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)

    $lastState = ""

    do {

        $response = Invoke-RestMethod `
            -Uri "$baseUrl/api/search/$jobId" `
            -Method Get `
            -Headers $headers `
            -TimeoutSec 15

        $state = $response.data.state

        if ($state -ne $lastState) {

            Write-Host "State: $state"

            $lastState = $state
        }

        if ($state -in @("COMPLETED", "FAILED", "CANCELLED")) {
            break
        }

        Start-Sleep -Milliseconds 500

    } while ((Get-Date) -lt $deadline)

    $timer.Stop()

    # SAVE RESULT

    $stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"

    $logDir = Join-Path $PSScriptRoot "storage\logs"

    New-Item -ItemType Directory `
        -Path $logDir -Force | Out-Null

    $logPath = Join-Path $logDir "search-test-$stamp.json"

    $json = $response | ConvertTo-Json -Depth 30

    [IO.File]::WriteAllText(
        $logPath,
        $json,
        (New-Object System.Text.UTF8Encoding($false))
    )

    Write-Host ""
    Write-Host "=== SEARCH RESULT ===" -ForegroundColor Cyan

    if ($state -notin @("COMPLETED", "FAILED", "CANCELLED")) {
        Write-Host "WAIT TIMEOUT: Job may still be running." `
            -ForegroundColor Yellow
    }

    Write-Host $json

    Write-Host ""
    Write-Host "Total time: $($timer.ElapsedMilliseconds) ms"
    Write-Host "Log: $logPath"

} catch {

    Write-Host ""
    Write-Host "=== SEARCH ERROR ===" -ForegroundColor Red
    Write-Host $_.Exception.Message

    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message
    }

} finally {

    Remove-Variable apiKey,headers `
        -ErrorAction SilentlyContinue
}