<#
.SYNOPSIS
    Runs the Bing Rewards Automator silently in the background and logs output to ./logs/.
.DESCRIPTION
    Intended for Windows Task Scheduler. Invokes Node.js without opening a visible console
    window and propagates the Node.js exit code back to the caller.
.EXAMPLE
    powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "D:\bing-rewards-automator\run-hidden.ps1"
.EXAMPLE
    powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "D:\bing-rewards-automator\run-hidden.ps1" --pc-only
#>

param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ScriptArgs
)

$ErrorActionPreference = 'Stop'

$ProjectDir = $PSScriptRoot
$LogsDir = Join-Path $ProjectDir 'logs'
if (-not (Test-Path $LogsDir)) {
    New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

# Prune log files older than 14 days
Get-ChildItem -Path $LogsDir -Filter 'run-*.log' -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } |
    Remove-Item -Force -ErrorAction SilentlyContinue

$DateStamp = Get-Date -Format 'yyyy-MM-dd'
$LogFile = Join-Path $LogsDir "run-$DateStamp.log"
$Timestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'

Add-Content -Path $LogFile -Value "[$Timestamp] === Launching Bing Rewards Automator ==="

$NodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCmd) {
    Add-Content -Path $LogFile -Value "[$Timestamp] ERROR: 'node' was not found in PATH."
    exit 1
}

Push-Location $ProjectDir
try {
    $EntryPoint = Join-Path $ProjectDir 'src\index.js'
    $ArgsList = @($EntryPoint)
    if ($ScriptArgs) {
        $ArgsList += $ScriptArgs
    }

    & $NodeCmd.Source @ArgsList *>> $LogFile
    $ExitCode = $LASTEXITCODE
}
finally {
    Pop-Location
}

$EndTimestamp = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
Add-Content -Path $LogFile -Value "[$EndTimestamp] === Finished with exit code $ExitCode ==="
exit $ExitCode
