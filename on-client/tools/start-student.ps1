param([ValidateRange(1024,65535)][int]$Port=5189,[string]$PersonalConfig)
$ErrorActionPreference='Stop'
$appRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$bundled=Join-Path $appRoot 'runtime/node.exe'
$node=if(Test-Path -LiteralPath $bundled -PathType Leaf){$bundled}else{(Get-Command node -ErrorAction Stop).Source}
$arguments=@((Join-Path $appRoot 'src/student-launcher.mjs'))
if(-not [string]::IsNullOrWhiteSpace($PersonalConfig)){$arguments+=@('--personal-config',$PersonalConfig)}
$oldPort=[Environment]::GetEnvironmentVariable('ON_PORT','Process')
try{$env:ON_PORT=[string]$Port;Write-Host "케셰브 연결 화면: http://127.0.0.1:$Port/connection/";Write-Host '종료하려면 Ctrl+C를 누르세요.';& $node @arguments;if($LASTEXITCODE -ne 0){throw 'SDP 앱을 실행하지 못했습니다. 위 오류 코드와 연결 안내를 확인하세요.'}}
finally{[Environment]::SetEnvironmentVariable('ON_PORT',$oldPort,'Process')}
