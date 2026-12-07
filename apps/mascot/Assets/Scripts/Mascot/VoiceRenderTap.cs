using UnityEngine;

// Attached only to the voice AudioSource. Both sisters and all queued lines use it.
public sealed class VoiceRenderTap : MonoBehaviour
{
    public readonly VoiceRenderHistory History = new VoiceRenderHistory();
    volatile int outputRate;
    volatile float targetGain = 1f;
    float gain = 1f;

    void OnEnable()
    {
        outputRate = AudioSettings.outputSampleRate;
        AudioSettings.OnAudioConfigurationChanged += Reconfigure;
    }
    void OnDisable() => AudioSettings.OnAudioConfigurationChanged -= Reconfigure;
    void Reconfigure(bool changed) => outputRate = AudioSettings.outputSampleRate;
    public void Duck(bool duck) => targetGain = duck ? 0.24f : 1f;

    void OnAudioFilterRead(float[] data, int channels)
    {
        int rate = outputRate;
        if (rate <= 0 || channels <= 0) return;
        float target = targetGain;
        if (target != 1f || gain != 1f)
        {
            float step = 1f / (rate * 0.015f);
            for (int frame = 0; frame < data.Length; frame += channels)
            {
                gain = gain < target ? System.Math.Min(gain + step, target) : System.Math.Max(gain - step, target);
                for (int c = 0; c < channels; c++) data[frame + c] *= gain;
            }
        }
        History.Write(data, channels, rate, AudioSettings.dspTime);
    }
}

