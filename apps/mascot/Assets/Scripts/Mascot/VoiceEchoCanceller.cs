using System;
using System.Runtime.InteropServices;

// The mixer and microphone run on different threads and do not deliver matching chunks.
// Index by the mixer clock, including the silence between separate AudioSource clips.
public sealed class VoiceRenderHistory
{
    const int Size = 32768;
    readonly short[] samples = new short[Size];
    readonly long[] stamps = new long[Size];
    readonly object sync = new object();

    public void Write(float[] pcm, int channels, int rate, double dspTime)
    {
        if (channels < 1 || rate < 1) return;
        int frames = pcm.Length / channels;
        double begin = dspTime * VoiceEchoCanceller.Rate;
        double ratio = (double)rate / VoiceEchoCanceller.Rate;
        long first = (long)Math.Ceiling(begin - 1e-6);
        long end = (long)Math.Ceiling(begin + frames / ratio - 1e-6);
        lock (sync)
        {
            for (long at = first; at < end; ++at)
            {
                int left = Math.Min(frames - 1, Math.Max(0, (int)Math.Floor((at - begin) * ratio + 1e-6)));
                int right = Math.Min(frames, Math.Max(left + 1, (int)Math.Floor((at + 1 - begin) * ratio + 1e-6)));
                float sum = 0;
                for (int i = left * channels; i < right * channels; i++) sum += pcm[i];
                int slot = (int)(at & (Size - 1));
                samples[slot] = VoiceEchoCanceller.Pcm16(sum / ((right - left) * channels));
                stamps[slot] = at + 1;
            }
        }
    }

    public void Read(long at, short[] output)
    {
        lock (sync)
        {
            for (int i = 0; i < output.Length; i++, at++)
            {
                int slot = (int)(at & (Size - 1));
                output[i] = stamps[slot] == at + 1 ? samples[slot] : (short)0;
            }
        }
    }
}

// SpeexDSP 1.2.1. One 20 ms frame, 400 ms for output buffering and room reflections.
public sealed class VoiceEchoCanceller : IDisposable
{
    public const int Rate = 16000, Frame = 320;
    const string Dll = "libspeexdsp-1";
    const CallingConvention Cdecl = CallingConvention.Cdecl;
    [DllImport(Dll, CallingConvention = Cdecl)] static extern IntPtr speex_echo_state_init(int frame, int length);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern void speex_echo_state_destroy(IntPtr state);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern int speex_echo_ctl(IntPtr state, int request, ref int value);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern void speex_echo_cancellation(IntPtr state, [In] short[] mic, [In] short[] played, [Out] short[] clean);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern IntPtr speex_preprocess_state_init(int frame, int rate);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern void speex_preprocess_state_destroy(IntPtr state);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern int speex_preprocess_ctl(IntPtr state, int request, ref int value);
    [DllImport(Dll, EntryPoint = "speex_preprocess_ctl", CallingConvention = Cdecl)] static extern int AttachEcho(IntPtr state, int request, IntPtr echo);
    [DllImport(Dll, CallingConvention = Cdecl)] static extern int speex_preprocess_run(IntPtr state, [In, Out] short[] clean);

    IntPtr echo, residual;
    readonly short[] mic = new short[Frame], far = new short[Frame], clean = new short[Frame];
    // A cold adaptive filter needs speech to learn the room. Test whether delayed
    // copies of recent render audio explain an entire mic block before opening VAD.
    // Speex's preprocessor outputs the preceding block (one frame of overlap-add).
    const int Search = Rate * 3 / 8;
    readonly short[] history = new short[Search + Frame], previousMic = new short[Frame];
    readonly float[] remainder = new float[Frame];
    long previousTime;
    bool havePrevious;
    int renderFrames;

    bool MatchesPlayback(VoiceRenderHistory reference)
    {
        reference.Read(previousTime - Search, history);
        double original = 0;
        for (int i = 0; i < Frame; i++) { remainder[i] = previousMic[i]; original += remainder[i] * remainder[i]; }
        if (original < Frame * 128.0 * 128.0) return false;
        bool hasRender = false;
        for (int i = 0; i < history.Length; i += 4) if (Math.Abs((int)history[i]) > 64) { hasRender = true; break; }
        if (!hasRender) return false;

        double energy = original;
        for (int tap = 0; tap < 4; tap++)
        {
            int best = 0;
            double bestScore = 0, gain = 0;
            // Search coarsely at 4 kHz, then refine the best delay at 16 kHz.
            void Consider(int offset, int stride)
            {
                double dot = 0, renderEnergy = 1;
                for (int i = 0; i < Frame; i += stride)
                {
                    double x = history[offset + i];
                    dot += x * remainder[i];
                    renderEnergy += x * x;
                }
                double score = dot * dot / renderEnergy;
                if (score > bestScore) { bestScore = score; best = offset; gain = dot / renderEnergy; }
            }
            for (int o = 0; o <= Search; o += 4) Consider(o, 4);
            int coarse = best;
            bestScore = 0;
            for (int o = Math.Max(0, coarse - 4); o <= Math.Min(Search, coarse + 4); o++) Consider(o, 1);
            if (bestScore < energy * (tap == 0 ? .45 : .10)) return false;
            energy = 0;
            for (int i = 0; i < Frame; i++)
            {
                remainder[i] -= (float)(gain * history[best + i]);
                energy += remainder[i] * remainder[i];
            }
            // Require an absolute residual below speech level as well as a good fit.
            double ceiling = renderFrames < 100 ? 1050.0 : 320.0;
            if (energy < original * .12 && energy < Frame * ceiling * ceiling) return true;
        }
        return false;
    }

    public VoiceEchoCanceller()
    {
        try
        {
            echo = speex_echo_state_init(Frame, Rate * 2 / 5);
            residual = speex_preprocess_state_init(Frame, Rate);
            if (echo == IntPtr.Zero || residual == IntPtr.Zero) throw new InvalidOperationException("SpeexDSP init failed");
            int rate = Rate, suppress = -48, doubleTalk = -12;
            if (speex_echo_ctl(echo, 24, ref rate) != 0 || AttachEcho(residual, 24, echo) != 0 ||
                speex_preprocess_ctl(residual, 20, ref suppress) != 0 || speex_preprocess_ctl(residual, 22, ref doubleTalk) != 0)
                throw new InvalidOperationException("SpeexDSP configuration failed");
        }
        catch { Dispose(); throw; }
    }

    public static short Pcm16(float x) => (short)(Math.Max(-1f, Math.Min(1f, x)) * 32767f);

    public void Process(float[] frame, VoiceRenderHistory reference, long firstSample)
    {
        reference.Read(firstSample, far);
        double renderEnergy = 0;
        for (int i = 0; i < Frame; i++) { mic[i] = Pcm16(frame[i]); renderEnergy += (double)far[i] * far[i]; }
        if (renderEnergy > Frame * 128.0 * 128.0 && renderFrames < 100) renderFrames++;
        speex_echo_cancellation(echo, mic, far, clean);
        speex_preprocess_run(residual, clean);
        double energy = 0;
        foreach (short x in clean) energy += (double)x * x;
        bool echoOnly = havePrevious && energy > Frame * 240.0 * 240.0 && MatchesPlayback(reference);
        for (int i = 0; i < Frame; i++) frame[i] = echoOnly ? 0f : clean[i] / 32768f;
        Array.Copy(mic, previousMic, Frame);
        previousTime = firstSample;
        havePrevious = true;
    }

    public void Dispose()
    {
        if (residual != IntPtr.Zero) { speex_preprocess_state_destroy(residual); residual = IntPtr.Zero; }
        if (echo != IntPtr.Zero) { speex_echo_state_destroy(echo); echo = IntPtr.Zero; }
    }
}

