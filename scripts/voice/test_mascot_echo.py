"""Windows offline AEC regression. Pass three WAVs: Noi, Sian, synthetic near-end speaker.
Optional --output DIR retains test signals for the local recognizer. No mic or speaker is opened.
Requires numpy, scipy and the Unity editor version recorded in the project.
"""
import argparse

import math
from pathlib import Path
import shutil
import subprocess
import tempfile

import numpy as np
from scipy.io import wavfile
from scipy.signal import correlate, correlation_lags, resample_poly

ROOT = Path(__file__).resolve().parents[2]
MASCOT = ROOT / "apps/mascot"
RATE = 16000

def read_voice(path):
    rate, data = wavfile.read(path)
    x = data.astype(np.float64)
    if x.ndim == 2:
        x = x.mean(axis=1)
    divisor = math.gcd(RATE, rate)
    x = resample_poly(x, RATE // divisor, rate // divisor)
    return x * (0.105 / np.sqrt(np.mean(x ** 2)))

def compile_probe(out):
    version = (MASCOT / "ProjectSettings/ProjectVersion.txt").read_text().splitlines()[0].split()[-1]
    editor = Path("C:/Program Files/Unity/Hub/Editor") / version / "Editor/Data"
    compiler = next((editor / "DotNetSdk/sdk").glob("*/Roslyn/bincore/csc.dll"))
    framework = editor / "MonoBleedingEdge/lib/mono/4.7.2-api/mscorlib.dll"
    subprocess.run([editor/"DotNetSdk/dotnet.exe", compiler, "-nologo", "-noconfig", "-nostdlib+",
                    "-platform:x64", "-optimize+", "-reference:"+str(framework), "-reference:"+str(framework.with_name("System.dll")), "-out:"+str(out/"probe.exe"),
                    MASCOT/"Assets/Scripts/Mascot/VoiceEchoCanceller.cs", MASCOT/"Assets/Scripts/Mascot/VoiceActivityGate.cs", Path(__file__).with_name("EchoProbe.cs")], check=True)
    shutil.copyfile(MASCOT/"Assets/Plugins/x86_64/libspeexdsp-1.dll", out/"libspeexdsp-1.dll")

def save_wave(path, x):
    wavfile.write(path, RATE, (np.clip(x,-1,1)*32767).astype(np.int16))

def run_case(out, label, far, near, delay):
    n = (len(near) + 10 * RATE) // 320 * 320
    playback = np.resize(np.r_[far, np.zeros(5200)], n)
    # Direct sound plus three signed reflections. Insert the third speaker after adaptation.
    mic = np.zeros(n)
    for offset, gain in [(delay,.58),(delay+139,-.22),(delay+524,.14),(delay+969,.06)]:
        mic[offset:] += gain * playback[:-offset]
    for kind, start in [("echo", 0), ("overlap", 5 * RATE), ("cold", RATE // 3)]:
        mixed = mic.copy()
        if kind != "echo":
            mixed[start:start+len(near)] += near
        for name, data in [("render",playback),("mic",mixed)]:
            data.astype("<f4").tofile(out/(name+".raw"))
        submitted = int(subprocess.check_output([out/"probe.exe", out/"render.raw", out/"mic.raw", out/"clean.raw"],text=True).strip())
        print(f"{label}/{kind}: {submitted} STT segments",flush=True)
        assert (submitted == 0) if kind == "echo" else (submitted >= 1)
        for i in range(submitted):
            save_wave(out/f"{label}-{kind}-stt-{i}.wav", np.fromfile(out/f"clean.raw.{i}",dtype="<f4"))
        clean = np.fromfile(out/"clean.raw",dtype="<f4").astype(np.float64)
        if kind == "echo":
            warm = slice(2*RATE, None)
            erle = 10*np.log10(np.sum(mic[warm]**2)/max(1e-14,np.sum(clean[warm]**2)))
            print(f"{label}: echo attenuation {erle:.1f} dB",flush=True)
            assert erle > 18
            save_wave(out/(label+"-echo.wav"), clean)
        else:
            section = clean[start:start+len(near)+2*320]
            corr = correlate(section, near, mode="full",method="fft")
            lag = correlation_lags(len(section),len(near))[np.argmax(corr)]
            assert 0 <= lag <= 640
            recovered = section[lag:lag+len(near)]
            similarity = np.corrcoef(near,recovered)[0,1]
            gain = 20*np.log10(np.linalg.norm(recovered)/np.linalg.norm(near))
            print(f"{label}: overlapping speaker correlation {similarity:.3f}, level {gain:+.1f} dB",flush=True)
            assert similarity > .72 and -8 < gain < 5
            save_wave(out/f"{label}-{kind}.wav", recovered)

def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("noi","sian","near"): p.add_argument(name,type=Path)
    p.add_argument("--output",type=Path)
    args = p.parse_args()
    with tempfile.TemporaryDirectory() as temp:
        out = (args.output or Path(temp)).resolve()
        out.mkdir(parents=True,exist_ok=True)
        compile_probe(out)
        near = read_voice(args.near)
        save_wave(out/"near.wav", near)
        for name, path, delay in [("noi",args.noi,880),("sian",args.sian,2112)]:
            run_case(out,name,read_voice(path),near,delay)

if __name__ == "__main__":
    main()

