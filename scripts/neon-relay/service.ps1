param(
    [Parameter(Mandatory=$true)][string]$Config,
    [ValidateSet('start','restart','status')][string]$Action='start',
    [ValidateSet('all','relay','guardian')][string]$Service='all'
)
$ErrorActionPreference='Stop'
$settings=(Resolve-Path -LiteralPath $Config).Path
$values=Get-Content -LiteralPath $settings -Raw|ConvertFrom-Json
$root=(Resolve-Path -LiteralPath $values.root).Path
$python=(Get-Command python.exe).Source
$names=if($Service -eq 'all'){@('relay','guardian')}else{@($Service)}
foreach($name in $names){
    $script=(Join-Path $PSScriptRoot ($name+'.py'))
    $heartbeat=if($name -eq 'guardian'){Join-Path $root 'guardian/heartbeat.json'}else{Join-Path $root 'heartbeat.json'}
    $proc=$null
    if(Test-Path -LiteralPath $heartbeat){
        $record=Get-Content -LiteralPath $heartbeat -Raw|ConvertFrom-Json
        $p=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$record.pid) -ErrorAction SilentlyContinue
        if($p -and $p.Name -eq 'python.exe' -and $p.CommandLine.Replace('\','/').Contains($script.Replace('\','/')) -and $p.CommandLine.Replace('\','/').Contains($settings.Replace('\','/'))){$proc=$p}
    }
    if($Action -eq 'status'){"$name active=$([bool]$proc) pid=$($proc.ProcessId)";continue}
    if($proc -and $Action -eq 'restart'){
        Stop-Process -Id $proc.ProcessId
        Wait-Process -Id $proc.ProcessId -Timeout 8 -ErrorAction SilentlyContinue
        $proc=$null
    }
    if($proc){"$name continues $($proc.ProcessId)";continue}
    $phase=if($name -eq 'guardian'){' run '}else{' '}
    $argList='-B -u "'+$script+'"'+$phase+'"'+$settings+'"'
    $stamp=[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss-fff')
    $logs=Join-Path $root ('service-'+$name+'-'+$stamp)
    $started=Start-Process -FilePath $python -ArgumentList $argList -WindowStyle Hidden -WorkingDirectory $root -RedirectStandardOutput ($logs+'.log') -RedirectStandardError ($logs+'.err') -PassThru
    "$name launched $($started.Id)"
}
