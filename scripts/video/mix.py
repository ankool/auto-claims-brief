"""Lay one narration clip per scene under the walkthrough and mux it in without re-encoding the picture.

usage: python mix.py <video.mp4> <frames.json> <clips_dir> <prefix> <out.mp4>
frames.json: [["01-title", 135], ...] scene ids and frame counts at 30 fps, in order.
A clip starts 0.35 s into its scene, or 0.3 s after the previous line ends if that is later, so a long
line can borrow the quiet start of the next scene. A line is sped up by at most 6% to fit.
"""
import json
import subprocess
import sys
from pathlib import Path

FPS, LEAD, TAIL, GAP, MAX_TEMPO = 30, 0.35, 0.25, 0.3, 1.06


def dur(p):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(p)]))


def main(video, frames, clips, prefix, out):
    scenes = json.loads(Path(frames).read_text())
    t, inputs, chains, prev_end = 0.0, [], [], 0.0
    for sid, n in scenes:
        length = n / FPS
        clip = next((Path(clips) / f"{prefix}-{sid}{ext}" for ext in (".wav", ".m4a") if (Path(clips) / f"{prefix}-{sid}{ext}").exists()), Path(clips) / "missing")
        if clip.exists():
            d = dur(clip)
            start = max(t + LEAD, prev_end + GAP)
            room = t + length - TAIL - start
            tempo = min(MAX_TEMPO, max(1.0, d / room)) if room > 0 else MAX_TEMPO
            prev_end = start + d / tempo
            if prev_end > t + length:
                print(f"note: {sid} runs {prev_end - t - length:.2f}s into the next scene", file=sys.stderr)
            i = len(inputs) // 2 + 1
            inputs += ["-i", str(clip)]
            ms = int(start * 1000)
            chains.append(f"[{i}:a]aresample=48000,atempo={tempo:.3f},adelay={ms}|{ms}[a{i}]")
            print(f"{sid}: at {start:6.2f}s, {d:.2f}s voice in a {length:.2f}s scene, tempo {tempo:.3f}")
        t += length
    if prev_end > t:
        sys.exit(f"narration ends {prev_end - t:.2f}s after the video; shorten a line")
    labels = "".join(f"[a{k}]" for k in range(1, len(chains) + 1))
    graph = ";".join(chains) + f";{labels}amix=inputs={len(chains)}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=7,apad[aout]"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", video, *inputs, "-filter_complex", graph,
                    "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest",
                    "-movflags", "+faststart", out], check=True)
    print("wrote", out, f"{dur(out):.2f}s")


if __name__ == "__main__":
    main(*sys.argv[1:])
