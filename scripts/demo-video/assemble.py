"""Turn screencast frames + timeline + narration into the final MP4."""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).parent
out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent.parent / "media" / "compliance-curve-demo.mp4"

fr = json.loads((HERE / "frames.json").read_text())
ts = fr["timestamps"]
t0 = ts[0]
timeline = json.loads((HERE / "timeline.json").read_text())

# Variable-rate frames -> concat list with per-frame durations (frame holds until the next one arrives).
lines = []
for i, t in enumerate(ts):
    nxt = ts[i + 1] if i + 1 < len(ts) else fr["end"]
    lines.append(f"file 'frames/{i:05d}.jpg'\nduration {max(nxt - t, 0.001):.4f}")
lines.append(f"file 'frames/{len(ts) - 1:05d}.jpg'")
(HERE / "frames.txt").write_text("\n".join(lines) + "\n")
total = fr["end"] - t0

# Narration: each scene's clip delayed to the moment its scene started on screen.
inputs, filters = [], ["[0:v]fps=30,scale=1600:900:flags=lanczos,format=yuv420p[vout]"]
for k, s in enumerate(timeline):
    inputs += ["-i", str(HERE / "tts" / f"{s['id']}.mp3")]
    ms = int(round((s["t"] - t0) * 1000))
    filters.append(f"[{k + 1}:a]adelay={ms}|{ms},aresample=48000[a{k}]")
mix = "".join(f"[a{k}]" for k in range(len(timeline)))
filters.append(f"{mix}amix=inputs={len(timeline)}:normalize=0:dropout_transition=0,"
               f"apad,atrim=0:{total:.3f},loudnorm=I=-16:TP=-1.5:LRA=11[aout]")

cmd = [
    "ffmpeg", "-y", "-v", "error", "-stats",
    "-f", "concat", "-safe", "0", "-i", str(HERE / "frames.txt"),
    *inputs,
    "-filter_complex", ";".join(filters),
    "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20",
    "-c:a", "aac", "-b:a", "160k",
    "-movflags", "+faststart",
    "-t", f"{total:.3f}",
    str(out),
]
subprocess.run(cmd, check=True, cwd=HERE)
print("wrote", out, f"{total:.1f}s")
