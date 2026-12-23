param([Parameter(Mandatory=$true)][string]$ConfigPath)
$env:PSModulePath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\Modules'
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$mutex = New-Object System.Threading.Mutex($false, 'Local\OasiporEfentoCollector')
if (-not $mutex.WaitOne(0)) { exit 0 }
$root = Split-Path -Parent $ConfigPath
$queue = Join-Path $root 'outbox'
$statusPath = Join-Path $root 'status.json'
$utf8 = New-Object System.Text.UTF8Encoding($false)
function Unprotect-Text([string]$Text) {
    $secure = ConvertTo-SecureString $Text
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
function Protect-Text([string]$Text) { ConvertFrom-SecureString (ConvertTo-SecureString $Text -AsPlainText -Force) }
function Write-Json([string]$Path, $Value) {
    $temp = "$Path.tmp"
    [IO.File]::WriteAllText($temp, ($Value | ConvertTo-Json -Depth 12 -Compress), $utf8)
    Move-Item -LiteralPath $temp -Destination $Path -Force
}
try {
    $config = (Unprotect-Text ([IO.File]::ReadAllText($ConfigPath))) | ConvertFrom-Json
    $destination = [Uri]$config.destination
    if ($destination.Scheme -ne 'https' -or $destination.Host -ne 'app-gestao-manutencao.vercel.app' -or $destination.AbsolutePath -ne '/api/ambiental/efento') { throw 'Unexpected destination' }
    if (-not (Test-Path -LiteralPath $queue)) { New-Item -ItemType Directory -Path $queue | Out-Null }
    $tokenPath = Join-Path $root 'gateway-session.txt'
    $token = if (Test-Path -LiteralPath $tokenPath) { Unprotect-Text ([IO.File]::ReadAllText($tokenPath)) } else { '' }
    $sensors = $null
    for ($attempt=0; $attempt -lt 2; $attempt++) {
        if (-not $token) {
            $basic = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("admin:$($config.password)"))
            $auth = Invoke-RestMethod -Uri "$($config.gateway)/auth/" -Headers @{Authorization="Basic $basic"} -TimeoutSec 10
            if (-not $auth.t) { throw 'Gateway authentication failed' }
            $token = [string]$auth.t
            [IO.File]::WriteAllText($tokenPath, (Protect-Text $token), $utf8)
        }
        try { $sensors = Invoke-RestMethod -Uri "$($config.gateway)/sensors/" -Headers @{token=$token} -TimeoutSec 10; break }
        catch {
            $code = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
            if (($code -eq 401 -or $code -eq 403) -and $attempt -eq 0) { $token=''; continue }
            throw 'Gateway unavailable'
        }
    }
    if (-not $sensors.s -or @($sensors.s).Count -gt 128) { throw 'Invalid gateway snapshot' }
    $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfff')
    Write-Json (Join-Path $queue "$stamp.json") @{sensors=@($sensors.s)}
    $sent=0; $inserted=0; $uploadError=$null
    foreach ($file in (Get-ChildItem -LiteralPath $queue -Filter '*.json' | Sort-Object Name | Select-Object -First 5)) {
        try {
            $bytes = [IO.File]::ReadAllBytes($file.FullName)
            $reply = Invoke-RestMethod -Uri $config.destination -Method Post -ContentType 'application/json; charset=utf-8' -Headers @{Authorization="Bearer $($config.key)"} -Body $bytes -TimeoutSec 15
            if ($null -eq $reply.inserted -or $null -eq $reply.sensors -or [int]$reply.sensors -lt 1) { throw 'Unexpected acknowledgement' }
            $sent++; $inserted += [int]$reply.inserted
            Remove-Item -LiteralPath $file.FullName
        } catch { $uploadError='App upload failed; snapshot retained'; break }
    }
    Write-Json $statusPath @{time=[DateTime]::UtcNow.ToString('o'); sensors=@($sensors.s).Count; sent=$sent; inserted=$inserted; queued=@(Get-ChildItem -LiteralPath $queue -Filter '*.json').Count; error=$uploadError}
    if ($uploadError) { exit 2 }
} catch {
    Write-Json $statusPath @{time=[DateTime]::UtcNow.ToString('o'); error='Collection failed; check connectivity and configuration'; queued=@(Get-ChildItem -LiteralPath $queue -Filter '*.json' -ErrorAction SilentlyContinue).Count}
    exit 1
} finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
