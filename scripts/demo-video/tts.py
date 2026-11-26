"""Generate per-scene narration with ElevenLabs (timestamped), skipping scenes already generated.

Reads ELEVEN_LABS_API from the environment. Writes tts/<id>.mp3 and tts/<id>.json (duration + sentence cue times).
"""
import base64
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "tts"
OUT.mkdir(exist_ok=True)
VOICE = "CwhRBWXzGAHq8TQ4Fs17"  # Roger: laid-back, resonant
KEY = os.environ["ELEVEN_LABS_API"]
scenes = json.loads((HERE / "scenes.json").read_text())
only = set(sys.argv[1:])


def duration(path):
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)])
    return float(out)


def cues(text, chars, starts, ends):
    """Split into caption chunks (sentences, long ones at commas) with start/end times from the alignment."""
    joined = "".join(chars)
    if joined != text:  # fall back to proportional timing rather than wasting the audio
        total = ends[-1]
        starts = [total * i / len(text) for i in range(len(text))]
        ends = [total * (i + 1) / len(text) for i in range(len(text))]
    pieces = []
    for m in re.finditer(r"[^.!?]+[.!?]*", text):
        s = m.group(0)
        if len(s.strip()) > 90 and "," in s:
            off = m.start()
            for part in re.finditer(r"[^,]+,?", s):
                pieces.append((off + part.start(), off + part.end()))
        else:
            pieces.append((m.start(), m.end()))
    result = []
    for a, b in pieces:
        seg = text[a:b].strip()
        if not seg:
            continue
        a2 = a + (len(text[a:b]) - len(text[a:b].lstrip()))
        b2 = a2 + len(seg) - 1
        result.append({"text": seg, "start": starts[a2], "end": ends[b2]})
    return result


for sc in scenes:
    if only and sc["id"] not in only:
        continue
    mp3 = OUT / f"{sc['id']}.mp3"
    meta = OUT / f"{sc['id']}.json"
    if mp3.exists() and meta.exists() and not only:
        continue
    body = json.dumps({
        "text": sc["text"],
        "model_id": "eleven_multilingual_v2",
        "voice_settings": {"stability": 0.45, "similarity_boost": 0.8, "style": 0.25, "use_speaker_boost": True},
    }).encode()
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE}/with-timestamps?output_format=mp3_44100_128",
        data=body,
        headers={"xi-api-key": KEY, "content-type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        data = json.loads(r.read())
    mp3.write_bytes(base64.b64decode(data["audio_base64"]))
    al = data["alignment"]
    info = {
        "duration": duration(mp3),
        "cues": cues(sc["text"], al["characters"], al["character_start_times_seconds"], al["character_end_times_seconds"]),
    }
    meta.write_text(json.dumps(info, indent=1))
    print(f"{sc['id']}: {info['duration']:.1f}s, {len(info['cues'])} cues")

total = sum(json.loads((OUT / f"{s['id']}.json").read_text())["duration"] for s in scenes if (OUT / f"{s['id']}.json").exists())
print(f"total narration {total:.1f}s")
