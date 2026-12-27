param(
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $scriptDir
$sourceFile = Join-Path $projectRoot 'native\GeminiWinBridge.cs'
$binDir = Join-Path $projectRoot 'bin'
$outputExe = Join-Path $binDir 'gemini-win-bridge.exe'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$fwDir = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$wpfDir = Join-Path $fwDir 'WPF'

if (-not (Test-Path $csc)) {
  throw "Built-in .NET Framework 4.8 compiler not found: $csc"
}
if (-not (Test-Path $sourceFile)) {
  throw "Source file not found: $sourceFile"
}
if (-not (Test-Path $binDir)) {
  New-Item -ItemType Directory -Path $binDir -Force | Out-Null
}

$refs = @(
  (Join-Path $wpfDir 'UIAutomationClient.dll'),
  (Join-Path $wpfDir 'UIAutomationTypes.dll'),
  (Join-Path $wpfDir 'WindowsBase.dll'),
  (Join-Path $fwDir 'System.Windows.Forms.dll'),
  (Join-Path $fwDir 'System.Drawing.dll'),
  (Join-Path $fwDir 'System.Web.Extensions.dll')
)

foreach ($ref in $refs) {
  if (-not (Test-Path $ref)) {
    throw "Required assembly reference not found: $ref"
  }
}

$cscArgs = @(
  '/nologo',
  '/target:exe',
  '/platform:anycpu',
  '/langversion:5',
  '/optimize+',
  '/utf8output',
  "/out:$outputExe"
)

foreach ($ref in $refs) {
  $cscArgs += "/r:$ref"
}
$cscArgs += $sourceFile

if (-not $Quiet) {
  Write-Host "Building $outputExe ..."
  Write-Host "Compiler: $csc"
}

& $csc @cscArgs
if ($LASTEXITCODE -ne 0) {
  throw "csc.exe failed with exit code $LASTEXITCODE"
}

if (-not (Test-Path $outputExe)) {
  throw "Expected output binary was not produced: $outputExe"
}

$info = Get-Item $outputExe
if (-not $Quiet) {
  Write-Host ("Built successfully: {0} ({1:N0} bytes)" -f $info.FullName, $info.Length)
}
