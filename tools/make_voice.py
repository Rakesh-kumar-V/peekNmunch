"""Make assets/voice/*.wav: the 36 spoken letter/number clips, with the desktop PopCorn game's own speech
engine (Flite, or eSpeak NG as a fallback) and the same processing (trim, pitch, normalise, soft edges).

Usage, from this folder, with the desktop game checked out next to it:
    ../PopCornGame/.venv/bin/python tools/make_voice.py ../PopCornGame assets/voice
"""
import sys
import wave

game, out = sys.argv[1], sys.argv[2]
sys.path.insert(0, game)
import numpy as np  # noqa: E402
from popcorn import voice as V  # noqa: E402
from popcorn.config import VoiceConfig  # noqa: E402

RATE = 22050  # the voices are 16 kHz, so this loses nothing
cfg = VoiceConfig()
eng = V._open_engine(cfg)
if eng is None:
    sys.exit("no speech engine (install libflite1 or libespeak-ng1)")
for sym in V.SYMBOLS:
    pcm, src = eng.synth(cfg.spoken.get(sym, sym))
    y = V._prepare(pcm, src, RATE, cfg.pitch)
    data = (y * 32767 * 0.9).astype(np.int16)  # the same level as the desktop game's Sound
    with wave.open(f"{out}/{sym}.wav", "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(data.tobytes())
print(f"{len(V.SYMBOLS)} clips made with {eng.name}")
