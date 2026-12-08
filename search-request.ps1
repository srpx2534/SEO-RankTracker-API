param(
    [string]$Keyword = "web tasarim",
    [string]$Domain = "teknobeta.com.tr",
    [string]$ApiUrl = "http://127.0.0.1:3000"
)

$ErrorActionPreference = "Stop"

function Get-EnvValue($name) {
    if (-not (Test-Path ".env")) { return $null }
    $lines = Get-Content ".env"
    foreach ($line in $lines) {
        $line = $line.Trim()
        if ($line.StartsWith("#") -or $line -eq "") { continue }
        if ($line -match "^\s*$name\s*=\s*(.+)$") {
            return $Matches[1].Trim().Trim('"').Trim("'")
        }
    }
    return $null
}

$ApiKey = Get-EnvValue "API_KEY"
if (-not $ApiKey) { $ApiKey = Get-EnvValue "APIKEY" }
if (-not $ApiKey) { $ApiKey = Get-EnvValue "api_key" }

if (-not $ApiKey) {
    Write-Host "Hata: .env dosyasinda API_KEY bulunamadi." -ForegroundColor Red
    exit 1
}

$headers = @{
    "Content-Type" = "application/json"
    "Authorization" = "Bearer $ApiKey"
    "X-API-Key" = $ApiKey
}

$body = @{
    keyword = $Keyword
    targetDomain = $Domain
    maxPages = 1
    language = "tr"
    country = "TR"
    includeSubdomains = $false
} | ConvertTo-Json

Write-Host "Istek gonderiliyor..." -ForegroundColor Cyan
Write-Host "Keyword: $Keyword | Domain: $Domain" -ForegroundColor Gray

try {
    $create = Invoke-RestMethod -Uri "$ApiUrl/api/search" -Method Post -Headers $headers -Body $body
    $jobId = $create.data.id
    Write-Host "Job olusturuldu: $jobId" -ForegroundColor Green

    try {
        Invoke-RestMethod -Uri "$ApiUrl/api/queue/run" -Method Post -Headers $headers | Out-Null
        Write-Host "Kuyruk calistirildi." -ForegroundColor Gray
    } catch {}

    Write-Host "Sonuc bekleniyor..." -ForegroundColor Cyan
    $maxWait = 120
    $waited = 0

    while ($waited -lt $maxWait) {
        Start-Sleep -Seconds 4
        $waited += 4

        $queue = Invoke-RestMethod -Uri "$ApiUrl/api/queue" -Method Get -Headers $headers
        $job = $queue.items | Where-Object { $_.id -eq $jobId }

        if (-not $job) {
            Write-Host "  [$waited sn] Job kuyrukta bulunamadi" -ForegroundColor DarkGray
            continue
        }

        $state = $job.state
        Write-Host "  [$waited sn] $state" -ForegroundColor DarkGray

        if ($state -eq "COMPLETED" -or $state -eq "FAILED") {
            Write-Host "`n=== SONUC ===" -ForegroundColor Green
            $job | ConvertTo-Json -Depth 10
            exit 0
        }
    }

    Write-Host "Zaman asimi." -ForegroundColor Yellow

} catch {
    Write-Host "Hata: $($_.Exception.Message)" -ForegroundColor Red
    if ($_.ErrorDetails.Message) {
        Write-Host $_.ErrorDetails.Message -ForegroundColor Yellow
    }
}