# 노이·시안 목소리(MeloTTS + RVC)를 켠다. 창 두 개: 한국어 기본 목소리(:9881)와 RVC 목소리 서버(:9880)
# 노이·시안 서버(TtsService)는 :9880만 부른다. 꺼져 있으면 글로만 답한다
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$env:PYTHONIOENCODING='utf-8'; `$env:PYTHONUTF8='1'; & 'C:\Dev\MeloTTS\.venv\Scripts\python.exe' '$PSScriptRoot\melo_server.py'"
Start-Sleep -Seconds 15
& "C:\Dev\Applio\.venv\Scripts\python.exe" "$PSScriptRoot\rvc_server.py"
