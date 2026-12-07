using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using Newtonsoft.Json.Linq;
using UnityEngine;
using UnityEngine.Networking;

// 음성 출력과 마이크를 동시에 열고, 에코를 제거한 샘플만 로컬 Whisper로 보낸다.
public sealed class VoiceInput : MonoBehaviour
{
    const int Rate = VoiceEchoCanceller.Rate, Frame = VoiceEchoCanceller.Frame;
    const float PreRoll = 0.3f;
    readonly VoiceActivityGate gate = new VoiceActivityGate();
    public event Action<string, VoicePlayer.Line> Heard;
    public event Action<bool> Speaking;
    public float EndSilence = 0.8f;
    public bool Available { get; private set; }
    public bool ServerDown { get; private set; }
    public bool Busy => inSpeech || sending > 0;
    public bool Listening => clip != null;
    public bool CanDuck { get; set; }

    string url;
    AudioClip clip;
    VoicePlayer player;
    VoicePlayer.Line overlap, awaitingText;
    float duckDeadline;
    VoiceEchoCanceller echo;
    float[] input;
    readonly float[] clean = new float[Frame];
    int readPos, inputFrame, session;
    long cursor;
    bool synced, inSpeech, ducked;
    double clockError;
    float fallbackLastVoice = -10f;
    readonly List<float> speech = new();
    readonly Queue<float> pre = new();
    int sending;

    public void Init(string sttUrl, VoicePlayer voice)
    {
        url = sttUrl.TrimEnd('/') + "/stt";
        player = voice;
    }

    public void StartListening()
    {
        if (Listening) return;
        if (Microphone.devices.Length == 0) { Available = false; Debug.LogWarning("[VoiceInput] 마이크가 없다"); return; }
        clip = Microphone.Start(null, true, 10, Rate);
        Available = Listening;
        if (!Available) return;
        CreateEcho();
        inputFrame = Math.Max(1, clip.frequency / 50);
        input = new float[inputFrame * clip.channels];
        readPos = 0;
        synced = false;
        ResetSpeech();
        AudioSettings.OnAudioConfigurationChanged += OnAudioChanged;
        Debug.Log("[VoiceInput] 듣기 시작 (AEC " + (echo != null ? "on" : "unavailable") + ")");
    }

    void CreateEcho()
    {
        echo?.Dispose();
        echo = null;
        try { echo = new VoiceEchoCanceller(); }
        catch (Exception e) { Debug.LogWarning("[VoiceInput] 에코 제거 초기화 실패. 재생 중 입력을 보호합니다. " + e.Message); }
    }

    void OnAudioChanged(bool deviceChanged)
    {
        // An endpoint change invalidates the fitted acoustic path and the mic cursor.
        if (!Listening) return;
        StopListening();
        StartListening();
    }

    public void StopListening()
    {
        if (!Listening) return;
        AudioSettings.OnAudioConfigurationChanged -= OnAudioChanged;
        session++;
        Microphone.End(null);
        Destroy(clip);
        clip = null;
        echo?.Dispose();
        echo = null;
        awaitingText = null;
        player?.RenderTap.Duck(false);
        if (inSpeech) Speaking?.Invoke(false);
        ResetSpeech();
    }

    void ResetSpeech()
    {
        inSpeech = false;
        gate.Reset();
        overlap = null;
        if (ducked && player != null && awaitingText == null) player.RenderTap.Duck(false);
        ducked = false;
        speech.Clear();
        pre.Clear();
    }

    void Update()
    {
        if (!Listening) return;
        if (awaitingText != null && (Time.unscaledTime >= duckDeadline || !awaitingText.SameReply(player.AudibleLine)))
        {
            awaitingText = null;
            if (!ducked) player.RenderTap.Duck(false);
        }
        int pos = Microphone.GetPosition(null);
        if (pos < 0) return;
        int n = (pos - readPos + clip.samples) % clip.samples;
        if (n < inputFrame) return;
        // Map the oldest unread capture sample to the mixer timeline. Smooth jitter
        // from the two device callbacks; chase long-term clock drift one sample at a time.
        long measured = (long)Math.Round(AudioSettings.dspTime * Rate - (double)n * Rate / clip.frequency);
        if (!synced || Math.Abs(measured - cursor) > Rate / 5)
        {
            if (synced) { if (inSpeech) Speaking?.Invoke(false); ResetSpeech(); CreateEcho(); }
            synced = true;
            cursor = measured;
            clockError = 0;
        }
        else
        {
            clockError += 0.025 * (measured - cursor - clockError);
            if (Math.Abs(clockError) > 32) cursor += Math.Sign(clockError);
        }
        bool protect = echo == null && player != null;
        if (protect && player.Busy) fallbackLastVoice = Time.unscaledTime;
        bool skip = protect && Time.unscaledTime - fallbackLastVoice < 0.6f;
        if (skip) { if (inSpeech) Speaking?.Invoke(false); ResetSpeech(); }
        while (n >= inputFrame)
        {
            bool ok = clip.GetData(input, readPos);
            readPos = (readPos + inputFrame) % clip.samples;
            n -= inputFrame;
            if (ok && !skip)
            {
                for (int i = 0; i < Frame; i++)
                {
                    int from = (i * inputFrame / Frame) * clip.channels;
                    float sum = 0;
                    for (int c = 0; c < clip.channels; c++) sum += input[from + c];
                    clean[i] = sum / clip.channels;
                }
                echo?.Process(clean, player.RenderTap.History, cursor);
                AcceptFrame();
            }
            cursor += Frame;
        }
    }

    void AcceptFrame()
    {
        var edge = gate.Step(clean, overlap != null ? Math.Max(1.2f, EndSilence) : EndSilence);
        if (!inSpeech)
        {
            foreach (float x in clean) pre.Enqueue(x);
            while (pre.Count > PreRoll * Rate) pre.Dequeue();
            if (edge != VoiceActivityGate.Edge.Start) return;
            inSpeech = true;
            speech.AddRange(pre);
            pre.Clear();
            Speaking?.Invoke(true);
        }
        else speech.AddRange(clean);
        if (edge == VoiceActivityGate.Edge.Start || edge == VoiceActivityGate.Edge.Continue)
        {
            if (gate.VoicedNow) overlap ??= player.AudibleLine;
            if (!ducked && CanDuck && overlap != null && gate.Sustained)
            {
                ducked = true;
                player.RenderTap.Duck(true);
            }
            return;
        }
        if (edge == VoiceActivityGate.Edge.Submit && sending < 2)
        {
            if (ducked) { awaitingText = overlap; duckDeadline = Time.unscaledTime + 2.5f; }
            StartCoroutine(Send(speech.ToArray(), overlap, session));
        }
        Speaking?.Invoke(false);
        ResetSpeech();
    }

    IEnumerator Send(float[] samples, VoicePlayer.Line line, int captureSession)
    {
        sending++;
        using var req = new UnityWebRequest(url, "POST");
        req.uploadHandler = new UploadHandlerRaw(Wav(samples));
        req.downloadHandler = new DownloadHandlerBuffer();
        req.SetRequestHeader("Content-Type", "audio/wav");
        req.timeout = 20;
        yield return req.SendWebRequest();
        sending--;
        if (captureSession != session) yield break;
        if (line != null && line == awaitingText)
        {
            awaitingText = null;
            if (!ducked) player.RenderTap.Duck(false);
        }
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
        if (text.Length > 0) Heard?.Invoke(text, line);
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

