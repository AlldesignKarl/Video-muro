"""Genera la voz en off (Kokoro TTS, espanol latino) y el timeline con tiempos por palabra."""
import json, os, re, sys
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

sys.path.insert(0, os.path.dirname(__file__))
from script_lines import LINES, TAIL

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, "build")
MODELS = os.environ.get("KOKORO_DIR", os.path.join(BUILD, "models"))
VOICE = os.environ.get("VOICE", "em_alex")
SPEED = float(os.environ.get("SPEED", "1.08"))
SR = 24000


def syllable_weight(word):
    w = word.lower()
    vowels = len(re.findall(r"[aeiouáéíóúü]+", w))
    return max(1, vowels) + 0.15 * len(re.sub(r"[^a-záéíóúüñ]", "", w))


def rms_env(audio, hop_s=0.01):
    hop = int(hop_s * SR)
    frames = len(audio) // hop
    return np.array([np.sqrt(np.mean(audio[i * hop:(i + 1) * hop] ** 2)) for i in range(frames)])


def trim(audio, pad=0.05):
    """Recorta silencio al inicio y al final con un umbral muy bajo (no corta consonantes)."""
    env = rms_env(audio)
    idx = np.where(env > 0.012 * env.max())[0]
    a = max(0, int((idx[0] * 0.01 - pad) * SR))
    b = min(len(audio), int(((idx[-1] + 1) * 0.01 + pad) * SR))
    return audio[a:b]


def silences(audio, min_len=0.09):
    env = rms_env(audio)
    silent = env < 0.05 * env.max()
    runs, i, n = [], 0, len(env)
    while i < n:
        if silent[i]:
            j = i
            while j < n and silent[j]:
                j += 1
            if i > 8 and j < n - 8 and (j - i) * 0.01 >= min_len:
                runs.append((i * 0.01, j * 0.01))
            i = j
        else:
            i += 1
    return runs


def find_pauses(audio, expected):
    """Para cada frontera de clausula esperada (segundos) usa el silencio claro mas cercano;
    si no hay uno cerca, se queda con la estimacion por silabas."""
    runs = silences(audio, 0.06)
    out, last = [], 0.0
    for e in expected:
        e = max(e, last + 0.15)
        cands = [r for r in runs if r[0] >= last + 0.1 and abs((r[0] + r[1]) / 2 - e) < 0.3]
        r = max(cands, key=lambda r: (r[1] - r[0]) - 0.3 * abs((r[0] + r[1]) / 2 - e)) if cands else (e, e)
        out.append(r)
        last = r[1]
    return out


def word_times(text, audio):
    dur = len(audio) / SR
    clauses = [c.strip() for c in re.split(r"(?<=[,:;])\s+|(?<=\.\.\.)\s+", text) if c.strip()]
    cw = [sum(syllable_weight(w) for w in c.split()) for c in clauses]
    expected = list(np.cumsum(cw)[:-1] / sum(cw) * dur)
    pauses = find_pauses(audio, expected)
    edges = [0.0] + [x for p in pauses for x in p] + [dur]
    spans = [(edges[2 * k], edges[2 * k + 1]) for k in range(len(clauses))]
    out = []
    for clause, (a, b) in zip(clauses, spans):
        words = clause.split()
        ws = np.array([syllable_weight(w) for w in words])
        cum = np.concatenate([[0], np.cumsum(ws)]) / ws.sum()
        for k, w in enumerate(words):
            out.append({"w": w, "t0": a + cum[k] * (b - a), "t1": a + cum[k + 1] * (b - a)})
    return out


def main():
    os.makedirs(os.path.join(BUILD, "voice"), exist_ok=True)
    k = Kokoro(os.path.join(MODELS, "kokoro-v1.0.onnx"), os.path.join(MODELS, "voices-v1.0.bin"))
    t = 0.0
    timeline = []
    full = []
    for lid, text, pre in LINES:
        audio, sr = k.create(text, voice=VOICE, speed=SPEED, lang="es-419", trim=False)
        assert sr == SR
        audio = trim(audio.astype(np.float32))
        path = os.path.join(BUILD, "voice", f"{lid}.wav")
        sf.write(path, audio, SR)
        t += pre
        dur = len(audio) / SR
        words = word_times(text, audio)
        for w in words:
            w["t0"] = round(w["t0"] + t, 3)
            w["t1"] = round(w["t1"] + t, 3)
        timeline.append({"id": lid, "text": text, "start": round(t, 3), "end": round(t + dur, 3), "words": words})
        full.append((t, audio))
        print(f"{lid:11s} {t:6.2f} -> {t + dur:6.2f}  ({dur:4.2f}s)")
        t += dur
    total = t + TAIL
    mix = np.zeros(int(total * SR) + 1, np.float32)
    for st, a in full:
        i = int(st * SR)
        mix[i:i + len(a)] += a
    sf.write(os.path.join(BUILD, "voice_full.wav"), mix, SR)
    with open(os.path.join(BUILD, "timeline.json"), "w") as f:
        json.dump({"duration": round(total, 3), "lines": timeline}, f, ensure_ascii=False, indent=1)
    print("TOTAL", round(total, 2))


if __name__ == "__main__":
    main()
