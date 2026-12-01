# 노이·시안 목소리 서버(CosyVoice3, 127.0.0.1:9880)를 켠다. 노이·시안 서버는 이 주소만 부른다(꺼져 있으면 글만)
# GPT-SoVITS 서버(start-tts.ps1)와 같은 주소라 둘 중 하나만 켠다
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"
& "C:\Dev\CosyVoice\.venv\Scripts\python.exe" "$PSScriptRoot\cosy_server.py"
