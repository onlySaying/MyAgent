# 노이·시안 목소리 서버(127.0.0.1:9880)를 켠다. 노이·시안 서버와 따로 켜 두면 답을 소리 내어 읽는다(꺼져 있으면 글만)
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"
$env:PATH = "C:\Dev\GPT-SoVITS;" + $env:PATH
& "C:\Dev\GPT-SoVITS\.venv\Scripts\python.exe" "$PSScriptRoot\tts_server.py"
