$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Src = Join-Path $Root "AdarshEtrkAgent\Program.cs"
$DistDir = Join-Path $Root "dist"
$BackendAsset = Join-Path (Split-Path -Parent $Root) "backend\agent_assets\AdarshEtrkAgent.exe"
$PadFile = Join-Path $Root "AdarshEtrkAgent\compat_pad.bin"
$OutExe = Join-Path $DistDir "AdarshEtrkAgent.exe"
$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $Csc)) {
    throw "csc.exe not found at $Csc"
}

New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $BackendAsset) | Out-Null

try {
    # 1.05 MB zero-filled embedded resource (<2 KB in ZIP) so v1.5.0/v1.6.0 agents auto-update smoothly
    $bytes = New-Object byte[] 1048576
    [System.IO.File]::WriteAllBytes($PadFile, $bytes)

    & $Csc `
        /nologo `
        /target:winexe `
        /platform:anycpu `
        /optimize+ `
        /out:"$OutExe" `
        /reference:System.dll `
        /reference:System.Core.dll `
        /resource:"$PadFile,compat_pad.bin" `
        "$Src"

    if ($LASTEXITCODE -ne 0) {
        throw "csc.exe compilation failed with exit code $LASTEXITCODE"
    }
}
finally {
    if (Test-Path $PadFile) {
        Remove-Item -Force $PadFile -ErrorAction SilentlyContinue
    }
}

Copy-Item -Force "$OutExe" "$BackendAsset"
$info = Get-Item "$BackendAsset"
Write-Host ("Built pure .NET 4.0 AnyCPU EXE (Win7-11 + WinHTTP TLS 1.2 + tamper lock): {0} ({1} bytes)" -f $info.FullName, $info.Length)
