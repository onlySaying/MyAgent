using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Networking;

// 노이·시안 목소리 재생기입니다. 서버가 문장마다 알려 주는 wav(/voice/…)를 받아 온 순서대로 이어서 튼다.
//   - 받기와 틀기를 나눈다: 앞 문장이 나오는 동안 다음 문장을 미리 받아 둔다(문장 사이가 끊기지 않게)
//   - 켜기/끄기는 PlayerPrefs("voice")에 기억한다(우클릭 메뉴)
//   - 지금 말하는 캐릭터를 Speaking으로 알려 준다(입을 움직이고 들썩이게)
public sealed class VoicePlayer : MonoBehaviour
{
    public sealed class Line
    {
        public string agentId, messageId, text;
        internal string replyGroup;
        public bool SameReply(Line other) => other == this || (replyGroup != null && other?.replyGroup == replyGroup);
        internal string url;
        internal AudioClip clip;
        internal bool done, cancelled;
    }

    public VoiceRenderTap RenderTap { get; private set; }
    Line lastAudible;
    float lastAudibleAt = -10f;
    public Line AudibleLine => source != null && source.isPlaying ? current :
        (Time.unscaledTime - lastAudibleAt < 0.20f ? lastAudible : null);
    readonly Queue<string> interrupted = new();
    readonly Dictionary<string, string> groups = new();
    readonly Queue<string> messageOrder = new();
    string userTurn;

    public void BeginTurn(string id) => userTurn = id;
    public void TrackMessage(string id)
    {
        if (id == null || groups.ContainsKey(id)) return;
        groups[id] = userTurn ?? id;
        messageOrder.Enqueue(id);
        if (messageOrder.Count > 128) groups.Remove(messageOrder.Dequeue());
    }

    readonly Queue<Line> queue = new();
    AudioSource source;
    Line current;
    readonly float[] outputSamples = new float[256];
    float mouthEnvelope;
    float mouthPeak;
    AudioClip mouthClip;
    bool mouthOpen;
    string baseUrl = "http://localhost:55558/";

    public bool Enabled
    {
        get => PlayerPrefs.GetInt("voice", 1) == 1;
        set { PlayerPrefs.SetInt("voice", value ? 1 : 0); if (!value) Stop(); }
    }

    // 문장 하나를 틀기 시작할 때(캐릭터, 그 문장 글, 길이초). 말풍선에 지금 말하는 문장을 자막처럼 띄운다
    public event Action<string, string, float> Started;

    // 틀고 있거나 줄 서 있는 목소리가 있다(혼잣말을 더 만들면 목소리가 밀려 말풍선과 어긋난다)
    public bool Busy => current != null || queue.Count > 0;

    public string Speaking => current != null && source != null && source.isPlaying ? current.agentId : null;

    public bool SampleMouth()
    {
        if (Speaking == null) { mouthEnvelope = mouthPeak = 0f; mouthOpen = false; mouthClip = null; return false; }
        if (mouthClip != source.clip)
        {
            mouthClip = source.clip;
            mouthEnvelope = mouthPeak = 0f;
            mouthOpen = false;
        }
        source.GetOutputData(outputSamples, 0);
        var energy = 0f;
        foreach (var sample in outputSamples) energy += sample * sample;
        var rms = Mathf.Sqrt(energy / outputSamples.Length);
        var rate = rms > mouthEnvelope ? 65f : 30f;
        mouthEnvelope = Mathf.Lerp(mouthEnvelope, rms, 1f - Mathf.Exp(-rate * Time.unscaledDeltaTime));
        mouthPeak = Mathf.Max(mouthEnvelope, mouthPeak * Mathf.Exp(-1.4f * Time.unscaledDeltaTime));
        var threshold = Mathf.Clamp(mouthPeak * 0.18f, 0.003f, 0.022f);
        mouthOpen = mouthEnvelope >= threshold * (mouthOpen ? 0.70f : 1f);
        return mouthOpen;
    }

    public void Init(string web)
    {
        baseUrl = web.TrimEnd('/') + "/";
        // 소리를 들으려면 장면에 AudioListener(귀)가 하나 있어야 한다. 장면을 코드로 만들어서 카메라에 없었다(그래서 처음엔 아무 소리도 안 났다)
        if (FindAnyObjectByType<AudioListener>() == null) gameObject.AddComponent<AudioListener>();
        var speaker = new GameObject("Mascot voice");
        speaker.transform.SetParent(transform, false);
        source = speaker.AddComponent<AudioSource>();
        RenderTap = speaker.AddComponent<VoiceRenderTap>();
        source.playOnAwake = false;
        source.spatialBlend = 0f;
    }

    public void Enqueue(string agentId, string url, string text = null, string messageId = null)
    {
        if (!Enabled || string.IsNullOrEmpty(url)) return;
        // Replay IDs are independent even when the original turn was interrupted.
        string group = messageId != null && groups.TryGetValue(messageId, out var turn) ? turn : messageId;
        if (group != null && interrupted.Contains(group)) return;
        var item = new Line { agentId = agentId, messageId = messageId, replyGroup = group, url = baseUrl + url.TrimStart('/'), text = text };
        queue.Enqueue(item);
        StartCoroutine(Fetch(item)); // 바로 받기 시작(앞 문장을 트는 동안)
    }

    public void Stop()
    {
        if (source != null) { source.Stop(); source.clip = null; }
        Release(current);
        current = lastAudible = null;
        while (queue.Count > 0) Release(queue.Dequeue());
        RenderTap?.Duck(false);
    }

    static void Release(Line line)
    {
        if (line == null) return;
        line.cancelled = true;
        if (line.clip != null) Destroy(line.clip);
    }

    public void Interrupt(Line line)
    {
        if (line == null) return;
        // Speech recognition can finish after another, unrelated reply has started.
        bool SameReply(Line other) => line.SameReply(other);
        if (line.replyGroup != null && !interrupted.Contains(line.replyGroup))
        {
            interrupted.Enqueue(line.replyGroup);
            if (interrupted.Count > 64) interrupted.Dequeue();
        }
        if (SameReply(current))
        {
            source.Stop();
            source.clip = null;
            Release(current);
            current = null;
        }
        if (SameReply(lastAudible)) lastAudible = null;
        int n = queue.Count;
        while (n-- > 0)
        {
            var item = queue.Dequeue();
            if (SameReply(item)) Release(item); else queue.Enqueue(item);
        }
        RenderTap.Duck(false);
    }

    IEnumerator Fetch(Line item)
    {
        using var req = UnityWebRequestMultimedia.GetAudioClip(item.url, AudioType.WAV);
        yield return req.SendWebRequest();
        if (item.cancelled) yield break;
        if (req.result == UnityWebRequest.Result.Success) item.clip = DownloadHandlerAudioClip.GetContent(req);
        else Debug.LogWarning($"목소리 받기 실패: {req.error} ({item.url})");
        item.done = true;
    }

    void Update()
    {
        if (source == null) return;
        if (source.isPlaying && current != null) { lastAudible = current; lastAudibleAt = Time.unscaledTime; }
        if (current != null && (source.isPlaying || !current.done)) return; // 트는 중, 또는 아직 받는 중
        if (current != null && current.clip != null && source.clip != current.clip) // 다 받았다 → 튼다
        {
            source.clip = current.clip;
            source.Play();
            Debug.Log($"[Voice] {current.agentId} {current.clip.length:0.0}초");
            Started?.Invoke(current.agentId, current.text, current.clip.length);
            return;
        }
        if (current?.clip != null) Destroy(current.clip);
        current = queue.Count > 0 ? queue.Dequeue() : null;
    }
}
