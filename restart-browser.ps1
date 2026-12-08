# Her arama oncesi tarayiciyi yeniden baslat (yeni profil)
$envContent = Get-Content .env -Raw
$apiKey = if ($envContent -match "(?m)^API_KEY=(.+)$") { $Matches[1].Trim().Trim("`"") } else { "" }
$headers = @{ "x-api-key" = $apiKey; "Content-Type" = "application/json" }

try {
    $list = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/browsers" -Headers $headers -ErrorAction SilentlyContinue
    foreach ($b in $list.data.items) {
        if ($b.id -and $b.state -eq "READY") {
            Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/browsers/stop" -Method POST -Headers $headers -Body (@{workerId=$b.id}|ConvertTo-Json) | Out-Null
            Write-Host "Durduruldu: $($b.id)"
        }
    }
} catch {}

Start-Sleep -Seconds 2

Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/browsers/start" -Method POST -Headers $headers -Body "{}" | Out-Null
Write-Host "[OK] Yeni profil ile tarayici baslatildi" -ForegroundColor Green
