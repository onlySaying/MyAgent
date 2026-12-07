using System;

// 20 ms frames. A few isolated residual peaks should neither duck TTS nor trigger Whisper.
public sealed class VoiceActivityGate
{
    public enum Edge { Waiting, Start, Continue, Submit, Discard }
    int consecutive, longest, voiced, silent, frames;
    float noise = .004f;
    public bool Active { get; private set; }
    public bool Sustained => longest >= 6;
    public bool VoicedNow => consecutive > 0;

    public void Reset()
    {
        consecutive = longest = voiced = silent = frames = 0;
        Active = false;
    }

    public Edge Step(float[] pcm, float endSilence)
    {
        double energy = 0;
        foreach (float x in pcm) energy += x * x;
        float rms = (float)Math.Sqrt(energy / pcm.Length);
        bool loud = rms > Math.Max(.012f, noise * 3.5f);
        consecutive = loud ? consecutive + 1 : 0;
        if (!Active)
        {
            if (!loud) noise += (rms < noise ? .2f : .01f) * (rms - noise);
            if (consecutive < 3) return Edge.Waiting;
            Active = true;
            longest = voiced = frames = consecutive;
            return Edge.Start;
        }
        frames++;
        if (loud) { voiced++; longest = Math.Max(longest, consecutive); silent = 0; }
        else silent++;
        if (silent * .02f < endSilence && frames < 585) return Edge.Continue;
        bool submit = voiced >= 10 && Sustained;
        Reset();
        return submit ? Edge.Submit : Edge.Discard;
    }
}

