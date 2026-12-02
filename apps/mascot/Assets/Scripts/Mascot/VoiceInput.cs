using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.Networking;

// 마이크로 듣고 글로 바꾼다(이 PC의 받아쓰기 서버 stt_server.py로 보낸다. 소리가 밖으로 나가지 않는다).
//   - 마이크를 계속 열어 두고, 말소리가 시작해서 끝나는 한 토막만 잘라 보낸다(조용할 때는 아무것도 보내지 않는다)
//   - 말소리 판단: 주변 소음 크기를 따라가며 그보다 뚜렷이 큰 소리. 말이 끊기고 EndSilence초 조용하면 한 토막 끝
//   - Paused: 캐릭터가 말하는 동안에는 듣지 않는다(자기 목소리를 알아듣지 않게)
//   - 받아쓴 글은 Heard로 알린다. 무엇을 할지는 MascotApp이 정한다(이름을 불렀는지, 말하기 버튼인지)
public sealed class VoiceInput : MonoBehaviour
{
    const int Rate = 16000;
    const float MinSpeech = 0.35f, MaxSpeech = 12f, PreRoll = 0.3f;

    public event Action<string> Heard;       // 받아쓴 글(빈 글은 알리지 않는다)
    public event Action<bool> Speaking;      // 말소리 시작/끝(듣는 중 표시용)
    public bool Paused;
    public float EndSilence = 0.8f;
    public bool Available { get; private set; }
    public bool ServerDown { get; private set; }
    public bool Busy => inSpeech || sending > 0;

    string url;
    AudioClip clip;
    string device;
    int readPos;
    float noise = 0.004f;
    bool inSpeech;
    float speechSecs, silenceSecs;
    readonly List<float> speech = new();
    readonly Queue<float> pre = new();
    int sending;

    public void Init(string sttUrl)
    {
        url = sttUrl.TrimEnd('/') + "/stt";
    }

    public bool Listening => clip != null;

    public void StartListening()
    {
        if (clip != null) return;
        if (Microphone.devices.Length == 0) { Available = false; Debug.LogWarning("[VoiceInput] 마이크가 없다"); return; }
        device = null; // 기본 마이크
        clip = Microphone.Start(device, true, 10, Rate);
        Available = clip != null;
        readPos = 0;
        ResetSpeech();
        Debug.Log($"[VoiceInput] 듣기 시작: {(Microphone.devices.Length > 0 ? Microphone.devices[0] : "?")}");
    }

    public void StopListening()
    {
        if (clip == null) return;
        Microphone.End(device);
        Destroy(clip);
        clip = null;
        if (inSpeech) Speaking?.Invoke(false);
        ResetSpeech();
    }

    void ResetSpeech()
    {
        inSpeech = false;
        speechSecs = silenceSecs = 0f;
        speech.Clear();
        pre.Clear();
    }

    void Update()
    {
        if (clip == null) return;
        var pos = Microphone.GetPosition(device);
        var n = pos - readPos;
        if (n < 0) n += clip.samples;
        if (n < Rate / 50) return; // 20ms 이상 모였을 때만
        // GetData는 끝을 넘으면 처음으로 돌아가 이어 읽는다
        var chunk = new float[n];
        clip.GetData(chunk, readPos);
        readPos = pos;
        if (Paused) { if (inSpeech) Speaking?.Invoke(false); ResetSpeech(); return; }

        const int Frame = Rate / 50;
        for (var i = 0; i + Frame <= n; i += Frame)
        {
            var e = 0f;
            for (var j = 0; j < Frame; j++) e += chunk[i + j] * chunk[i + j];
            var rms = Mathf.Sqrt(e / Frame);
            var loud = rms > Mathf.Max(0.012f, noise * 3.5f);
            if (!inSpeech)
            {
                noise = Mathf.Lerp(noise, rms, rms < noise ? 0.2f : 0.01f); // 소음 크기를 천천히 따라간다
                for (var j = 0; j < Frame; j++) pre.Enqueue(chunk[i + j]);
                while (pre.Count > PreRoll * Rate) pre.Dequeue();
                if (!loud) continue;
                inSpeech = true;
                speech.AddRange(pre);
                pre.Clear();
                speechSecs = silenceSecs = 0f;
                Speaking?.Invoke(true);
                continue;
            }
            for (var j = 0; j < Frame; j++) speech.Add(chunk[i + j]);
            if (loud) { speechSecs += 0.02f; silenceSecs = 0f; } else silenceSecs += 0.02f;
            if (silenceSecs < EndSilence && speech.Count < MaxSpeech * Rate) continue;
            var done = speech.ToArray();
            var spoke = speechSecs;
            Speaking?.Invoke(false);
            ResetSpeech();
            if (spoke >= MinSpeech && sending < 2) StartCoroutine(Send(done));
        }
    }

    IEnumerator Send(float[] samples)
    {
        sending++;
        using var req = new UnityWebRequest(url, "POST");
        req.uploadHandler = new UploadHandlerRaw(Wav(samples));
        req.downloadHandler = new DownloadHandlerBuffer();
        req.SetRequestHeader("Content-Type", "audio/wav");
        req.timeout = 20;
        yield return req.SendWebRequest();
        sending--;
        if (req.result != UnityWebRequest.Result.Success)
        {
            if (!ServerDown) Debug.LogWarning($"[VoiceInput] 받아쓰기 서버 연결 실패: {req.error}");
            ServerDown = true;
            yield break;
        }
        ServerDown = false;
        string text;
        try { text = ((string)JObject.Parse(req.downloadHandler.text)["text"] ?? "").Trim(); }
        catch { yield break; }
        Debug.Log($"[VoiceInput] {samples.Length / (float)Rate:0.0}초 → \"{text}\"");
        if (text.Length > 0) Heard?.Invoke(text);
    }

    static byte[] Wav(float[] s)
    {
        var data = new byte[44 + s.Length * 2];
        void Str(int at, string v) => Encoding.ASCII.GetBytes(v).CopyTo(data, at);
        void I32(int at, int v) => BitConverter.GetBytes(v).CopyTo(data, at);
        void I16(int at, short v) => BitConverter.GetBytes(v).CopyTo(data, at);
        Str(0, "RIFF"); I32(4, 36 + s.Length * 2); Str(8, "WAVE"); Str(12, "fmt "); I32(16, 16); I16(20, 1); I16(22, 1);
        I32(24, Rate); I32(28, Rate * 2); I16(32, 2); I16(34, 16); Str(36, "data"); I32(40, s.Length * 2);
        for (var i = 0; i < s.Length; i++) I16(44 + i * 2, (short)(Mathf.Clamp(s[i], -1f, 1f) * 32767f));
        return data;
    }

    void OnDestroy() => StopListening();
}
