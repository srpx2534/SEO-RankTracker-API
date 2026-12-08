param(
    [string]$Keyword = "web tasarim",
    [string]$Domain = "teknobeta.com.tr",
    [string]$ApiUrl = "http://127.0.0.1:3000"
)

$ErrorActionPreference = "Continue"

function Get-EnvValue($name) {
    if (-not (Test-Path ".env")) { 
        Write-Host ".env dosyasi bulunamadi." -ForegroundColor Yellow
        return $null 
    }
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

Write-Host "=== Search Request Basladi ===" -ForegroundColor Cyan

$ApiKey = Get-EnvValue "API_KEY"
if (-not $ApiKey) { $ApiKey = Get-EnvValue "APIKEY" }
if (-not $ApiKey) { $ApiKey = Get-EnvValue "api_key" }

if (-not $ApiKey) {
    Write-Host "Hata: .env dosyasinda API_KEY bulunamadi." -ForegroundColor Red
    if (Test-Path ".env") { 
        Write-Host "Mevcut .env icerigi:" -ForegroundColor Yellow
        Get-Content ".env" | ForEach-Object { Write-Host "  $_" }
    }
    exit 1
}

Write-Host "API Key bulundu (ilk 8 karakter): $($ApiKey.Substring(0, [Math]::Min(8, $ApiKey.Length)))..." -ForegroundColor Green

$headers = @{
    "Content-Type" = "application/json"
    "Authorization" = "Bearer $ApiKey"
    "X-API-Key" = $ApiKey
}

Write-Host "Sunucu kontrol ediliyor..." -ForegroundColor Cyan
try {
    $null = Invoke-RestMethod -Uri "$ApiUrl/api/system/health" -Method Get -Headers $headers -TimeoutSec 5
    Write-Host "Sunucu ayakta." -ForegroundColor Green
} catch {
    Write-Host "Sunucu yanit vermiyor." -ForegroundColor Yellow
    Write-Host "Hata: $($_.Exception.Message)" -ForegroundColor DarkGray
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
Write-Host "URL: $ApiUrl/api/search" -ForegroundColor Gray
Write-Host "Keyword: $Keyword | Domain: $Domain" -ForegroundColor Gray

try {
    $create = Invoke-RestMethod -Uri "$ApiUrl/api/search" -Method Post -Headers $headers -Body $body -TimeoutSec 15
    $jobId = $create.data.id
    Write-Host "Job olusturuldu: $jobId" -ForegroundColor Green

    try {
        Invoke-RestMethod -Uri "$ApiUrl/api/queue/run" -Method Post -Headers $headers -TimeoutSec 10 | Out-Null
        Write-Host "Kuyruk calistirildi." -ForegroundColor Gray
    } catch {
        Write-Host "Kuyruk calistirma uyarisi..." -ForegroundColor DarkYellow
    }

    Write-Host "Sonuc bekleniyor..." -ForegroundColor Cyan
    $maxWait = 120
    $waited = 0

    while ($waited -lt $maxWait) {
        Start-Sleep -Seconds 4
        $waited += 4

        try {
            $jobRes = Invoke-RestMethod -Uri "$ApiUrl/api/search/$jobId" -Method Get -Headers $headers -TimeoutSec 10
            $state = $jobRes.data.state
            Write-Host "  [$waited sn] $state" -ForegroundColor DarkGray

            if ($state -eq "COMPLETED" -or $state -eq "FAILED") {
                Write-Host "`n=== SONUC ===" -ForegroundColor Green
                $jobRes.data | ConvertTo-Json -Depth 10
                exit 0
            }
        } catch {
            Write-Host "  [$waited sn] Sorgulama hatasi" -ForegroundColor DarkGray
        }
    }

    Write-Host "Zaman asimi." -ForegroundColor Yellow

} catch {
    Write-Host "Hata: $($_.Exception.Message)" -ForegroundColor Red
    if ($_.ErrorDetails.Message) {
        Write-Host "Detay: $($_.ErrorDetails.Message)" -ForegroundColor Yellow
    }
}