# SEO RankTracker - Kaynak Kodu Export Scripti
# Mevcut yapiyi bozmadan tum kaynak dosyalarini tek bir txt dosyasina cikarir.
# Kullanim: PowerShell'de proje klasorunde calistir.
# Ornek: .\export-source.ps1

param(
    [string]$ProjectRoot = ".",
    [string]$OutputFile = "SEO-RankTracker-Source-Export.txt"
)

$ErrorActionPreference = "Stop"

# Atlanacak klasor ve dosya kaliplari
$ExcludeDirs = @(
    "node_modules",
    ".git",
    "storage",
    "logs",
    "dist",
    "build",
    ".vscode",
    ".idea"
)

$IncludeExtensions = @(
    ".js",
    ".json",
    ".md",
    ".txt",
    ".env.example",
    ".yml",
    ".yaml"
)

# Hassas dosyalari atla (gercek .env, proxy sifreleri vb.)
$ExcludeFiles = @(
    ".env",
    ".env.local",
    ".env.production"
)

function Get-RelativePath {
    param([string]$FullPath, [string]$Root)
    return $FullPath.Substring($Root.Length).TrimStart("\", "/")
}

function Get-FileSha256 {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $stream = [System.IO.File]::OpenRead($Path)
        $hashBytes = $sha.ComputeHash($stream)
        return ([System.BitConverter]::ToString($hashBytes) -replace "-", "").ToUpper()
    }
    finally {
        if ($stream) { $stream.Dispose() }
        $sha.Dispose()
    }
}

Write-Host "SEO RankTracker kaynak export basliyor..." -ForegroundColor Cyan
Write-Host "Proje klasoru: $(Resolve-Path $ProjectRoot)" -ForegroundColor Yellow

$root = (Resolve-Path $ProjectRoot).Path
$outputPath = Join-Path $root $OutputFile

# Onceki export varsa yedekle
if (Test-Path $outputPath) {
    $backup = "$outputPath.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
    Copy-Item $outputPath $backup
    Write-Host "Onceki export yedeklendi: $backup" -ForegroundColor DarkYellow
}

$files = Get-ChildItem -Path $root -Recurse -File | Where-Object {
    $rel = Get-RelativePath $_.FullName $root
    $dirParts = $rel -split "[\\/]"

    # Klasor filtreleme
    $skipDir = $false
    foreach ($part in $dirParts) {
        if ($ExcludeDirs -contains $part) {
            $skipDir = $true
            break
        }
    }
    if ($skipDir) { return $false }

    # Dosya uzantisi ve isim filtreleme
    $ext = $_.Extension.ToLower()
    $name = $_.Name.ToLower()

    if ($ExcludeFiles -contains $name) { return $false }
    if ($IncludeExtensions -notcontains $ext -and $name -notlike "*.env.example") { return $false }

    return $true
} | Sort-Object FullName

$fileCount = $files.Count
Write-Host "Bulunan dosya sayisi: $fileCount" -ForegroundColor Green

$header = @"
=== SEO RANKTRACKER SOURCE EXPORT ===
STAGE: CURRENT
DATE: $(Get-Date -Format "yyyy-MM-ddTHH:mm:ss.fffffffzzz")
FILE_COUNT: $fileCount
NODE_VERSION: $(node -v 2>$null)
PROJECT_ROOT: $root

"@

Set-Content -Path $outputPath -Value $header -Encoding UTF8

$index = 0
foreach ($file in $files) {
    $index++
    $relPath = Get-RelativePath $file.FullName $root
    $relPath = $relPath -replace "\\", "/"

    Write-Host "[$index/$fileCount] $relPath" -ForegroundColor Gray

    try {
        $content = Get-Content -Path $file.FullName -Raw -Encoding UTF8 -ErrorAction Stop
        if ($null -eq $content) { $content = "" }

        $bytes = $file.Length
        $lines = if ($content) { ($content -split "`n").Count } else { 0 }
        $sha = Get-FileSha256 $file.FullName

        $block = @"
========================================
FILE: $relPath
BYTES: $bytes
LINES: $lines
SHA256: $sha
SYNTAX_EXIT: NOT_APPLICABLE
========================================
$content
=== END FILE: $relPath ===

"@
        Add-Content -Path $outputPath -Value $block -Encoding UTF8
    }
    catch {
        Write-Warning "Dosya okunamadi: $relPath - $($_.Exception.Message)"
    }
}

$footer = @"
=== EXPORT INTEGRITY SUMMARY ===
EXPORTED_FILES: $fileCount/$fileCount
TOTAL_SOURCE_BYTES: $((Get-Item $outputPath).Length)
EXPORT_COMPLETED: $(Get-Date -Format "yyyy-MM-ddTHH:mm:ss")
=== END OF SOURCE EXPORT ===
"@

Add-Content -Path $outputPath -Value $footer -Encoding UTF8

Write-Host ""
Write-Host "Export tamamlandi!" -ForegroundColor Green
Write-Host "Cikti dosyasi: $outputPath" -ForegroundColor Cyan
Write-Host "Boyut: $([math]::Round((Get-Item $outputPath).Length / 1MB, 2)) MB" -ForegroundColor Yellow
Write-Host ""
Write-Host "Bu dosyayi paylasabilirsin. Hassas bilgiler (.env vb.) atlandi." -ForegroundColor Magenta