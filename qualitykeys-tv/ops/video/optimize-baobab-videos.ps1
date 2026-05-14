param(
  [string]$InputPath = "",
  [string]$OutputPath = "",
  [ValidateSet("balanced", "quality", "small")]
  [string]$Preset = "balanced",
  [switch]$KeepAudio,
  [switch]$Recursive
)

$ErrorActionPreference = "Stop"

function Write-Info($Message) {
  Write-Host "[Baobab] $Message"
}

function Get-FfmpegCommand {
  if (-not [string]::IsNullOrWhiteSpace($env:FFMPEG_PATH) -and (Test-Path -LiteralPath $env:FFMPEG_PATH)) {
    return (Resolve-Path -LiteralPath $env:FFMPEG_PATH).Path
  }

  $projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
  $candidates = @(
    (Join-Path $projectRoot 'tools\ffmpeg\ffmpeg.exe'),
    (Join-Path $projectRoot 'node_modules\ffmpeg-static\ffmpeg.exe'),
    (Join-Path $projectRoot 'desktop\node_modules\ffmpeg-static\ffmpeg.exe'),
    (Join-Path $projectRoot 'desktop\node_modules\ffmpeg-static\bin\win32\x64\ffmpeg.exe')
  )

  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      return (Resolve-Path -LiteralPath $candidate).Path
    }
  }

  $command = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($command) {
    return $command.Source
  }

  throw "No se ha encontrado ffmpeg incluido con Baobab. Vuelve a ejecutar el instalador o reinstala la aplicacion."
}

function Select-InputFolder {
  Add-Type -AssemblyName System.Windows.Forms
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = "Selecciona la carpeta donde estan los videos originales"
  $dialog.ShowNewFolderButton = $false
  if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
    throw "No se selecciono ninguna carpeta."
  }
  return $dialog.SelectedPath
}

function Get-EncoderSettings {
  switch ($Preset) {
    "quality" {
      return @{
        Crf = "20"
        MaxRate = "10M"
        BufSize = "20M"
      }
    }
    "small" {
      return @{
        Crf = "24"
        MaxRate = "6M"
        BufSize = "12M"
      }
    }
    default {
      return @{
        Crf = "22"
        MaxRate = "8M"
        BufSize = "16M"
      }
    }
  }
}

try {
  $ffmpeg = Get-FfmpegCommand

  if ([string]::IsNullOrWhiteSpace($InputPath)) {
    $InputPath = Select-InputFolder
  }

  $resolvedInput = Resolve-Path -LiteralPath $InputPath
  $inputItem = Get-Item -LiteralPath $resolvedInput

  if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $baseOutput = if ($inputItem.PSIsContainer) { $inputItem.FullName } else { $inputItem.DirectoryName }
    $OutputPath = Join-Path $baseOutput "Baobab-TV-Optimized"
  }

  New-Item -ItemType Directory -Force -Path $OutputPath | Out-Null

  $allowedExtensions = @(".mp4", ".mov", ".m4v", ".webm", ".avi", ".mkv")
  if ($inputItem.PSIsContainer) {
    $searchOption = if ($Recursive) { "-Recurse" } else { "" }
    if ($Recursive) {
      $files = Get-ChildItem -LiteralPath $inputItem.FullName -File -Recurse | Where-Object { $allowedExtensions -contains $_.Extension.ToLowerInvariant() }
    } else {
      $files = Get-ChildItem -LiteralPath $inputItem.FullName -File | Where-Object { $allowedExtensions -contains $_.Extension.ToLowerInvariant() }
    }
  } else {
    if ($allowedExtensions -notcontains $inputItem.Extension.ToLowerInvariant()) {
      throw "El archivo seleccionado no parece ser un video compatible."
    }
    $files = @($inputItem)
  }

  if (-not $files -or $files.Count -eq 0) {
    throw "No se encontraron videos para optimizar."
  }

  $settings = Get-EncoderSettings
  Write-Info "Videos encontrados: $($files.Count)"
  Write-Info "Carpeta de salida: $OutputPath"
  Write-Info "Preset: $Preset"
  Write-Info "Audio: $(if ($KeepAudio) { 'conservar en AAC' } else { 'pista silenciosa AAC para maxima compatibilidad TV' })"
  Write-Host ""

  foreach ($file in $files) {
    $outputFile = Join-Path $OutputPath ($file.BaseName + "-tv.mp4")
    Write-Info "Optimizando: $($file.Name)"

    $audioInputArgs = @()
    $audioArgs = if ($KeepAudio) {
      @("-map", "0:a?", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000")
    } else {
      $audioInputArgs = @("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000")
      @("-map", "1:a:0", "-shortest", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-ar", "48000")
    }

    $args = @(
      "-hide_banner",
      "-y",
      "-i", $file.FullName
    ) + $audioInputArgs + @(
      "-map", "0:v:0"
    ) + $audioArgs + @(
      "-sn",
      "-dn",
      "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30,format=yuv420p",
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", $settings.Crf,
      "-maxrate", $settings.MaxRate,
      "-bufsize", $settings.BufSize,
      "-profile:v", "main",
      "-level", "4.0",
      "-g", "60",
      "-keyint_min", "60",
      "-sc_threshold", "0",
      "-movflags", "+faststart",
      $outputFile
    )

    & $ffmpeg @args
    if ($LASTEXITCODE -ne 0) {
      throw "ffmpeg fallo al optimizar $($file.Name)."
    }
  }

  Write-Host ""
  Write-Info "Listo. Sube al panel los archivos terminados en -tv.mp4 desde:"
  Write-Info $OutputPath
} catch {
  Write-Host ""
  Write-Host "No se pudo optimizar el video." -ForegroundColor Red
  Write-Host $_.Exception.Message -ForegroundColor Yellow
  exit 1
}
