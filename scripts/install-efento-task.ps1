param([Parameter(Mandatory=$true)][string]$ConfigPath)
$env:PSModulePath = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\Modules'
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $ConfigPath
$collector=Join-Path $root 'efento-collector.ps1'
$launcher=Join-Path $root 'efento-launcher.vbs'
$exe=Join-Path $env:WINDIR 'System32\wscript.exe'
if (-not (Test-Path -LiteralPath $collector) -or -not (Test-Path -LiteralPath $launcher) -or -not (Test-Path -LiteralPath $ConfigPath) -or -not (Test-Path -LiteralPath $exe)) { throw 'Missing collector, windowless launcher or protected configuration' }
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$action=New-ScheduledTaskAction -Execute $exe -Argument "//B //Nologo `"$launcher`" `"$ConfigPath`""
$triggers=@((New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)), (New-ScheduledTaskTrigger -AtLogOn -User $identity.Name))
$principal=New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Oasipor - Recolha Efento' -Action $action -Trigger $triggers -Principal $principal -Settings $settings -Description 'Read-only Efento collection and secure outbound delivery to the Oasipor app.' -Force | Out-Null
Write-Output 'Collector task registered. Runs every minute while this Windows user is logged in.'
