using System;
using System.IO;
using System.Collections.Generic;

// Offline exercise of the same mixer-reference ring and native AEC as the Unity player.
// Input: synchronized mono 16 kHz float files. No sound device is opened.
class EchoProbe
{
    static void Main(string[] args)
    {
        using (var reference = new BinaryReader(File.OpenRead(args[0])))
        using (var mic = new BinaryReader(File.OpenRead(args[1])))
        using (var result = new BinaryWriter(File.Create(args[2])))
        using (var echo = new VoiceEchoCanceller())
        {
            const int frame = VoiceEchoCanceller.Frame;
            var input = new float[frame];
            var stereo = new float[frame * 3 * 2];
            var history = new VoiceRenderHistory();
            var gate = new VoiceActivityGate();
            var preroll = new Queue<float>();
            var utterance = new List<float>();
            int submitted = 0;
            long start = 0;
            while (reference.BaseStream.Position + 4 * frame <= reference.BaseStream.Length)
            {
                for (int i = 0; i < frame; i++)
                {
                    float x = reference.ReadSingle();
                    input[i] = mic.ReadSingle();
                    for (int j = 0; j < 6; j++) stereo[6 * i + j] = x;
                }
                history.Write(stereo, 2, 48000, start / 16000.0);
                echo.Process(input, history, start);
                bool active = gate.Active;
                var edge = gate.Step(input, 1.2f);
                if (!active)
                {
                    foreach (float x in input) preroll.Enqueue(x);
                    while (preroll.Count > 4800) preroll.Dequeue();
                    if (edge == VoiceActivityGate.Edge.Start) { utterance.AddRange(preroll); preroll.Clear(); }
                }
                else utterance.AddRange(input);
                if (edge == VoiceActivityGate.Edge.Submit)
                {
                    using (var segment = new BinaryWriter(File.Create(args[2] + "." + submitted)))
                        foreach (float x in utterance) segment.Write(x);
                    submitted++;
                }
                if (edge == VoiceActivityGate.Edge.Submit || edge == VoiceActivityGate.Edge.Discard) utterance.Clear();
                foreach (float x in input) result.Write(x);
                start += frame;
            }
            Console.WriteLine(submitted);
        }
    }
}

