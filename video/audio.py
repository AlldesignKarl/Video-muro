"""Sintetiza la musica de fondo y los efectos de sonido, y los mezcla con la voz en off.

Salida: build/mix.wav (48 kHz, estereo).
"""
import os
import sys

import numpy as np
import soundfile as sf
from scipy import signal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cues import DUR, SFX, T, jet_amt, ls, rain_amt  # noqa: E402
import render  # noqa: E402  (etiquetas, insignias y tarjetas para sincronizar los "pops")

SR = 48000
BUILD = render.BUILD
N = int((DUR + 0.5) * SR)
rng = np.random.default_rng(11)


def tvec(d):
    return np.arange(int(d * SR)) / SR


def env_ad(n, a, d):
    """Envolvente ataque/decaimiento exponencial."""
    t = np.arange(n) / SR
    e = np.exp(-t / max(d, 1e-4))
    if a > 0:
        e *= np.clip(t / a, 0, 1)
    return e


def noise(d):
    return rng.standard_normal(int(d * SR))


def bp(x, lo, hi, order=2):
    sos = signal.butter(order, [lo, hi], btype="band", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def lp(x, f, order=2):
    sos = signal.butter(order, f, btype="low", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def hp(x, f, order=2):
    sos = signal.butter(order, f, btype="high", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def sweep_filter(x, f0, f1, q=1.5, blocks=80):
    """Pasabanda cuya frecuencia central barre de f0 a f1 (por bloques, con estado)."""
    out = np.zeros_like(x)
    n = len(x)
    zi = None
    for b in range(blocks):
        a, e = n * b // blocks, n * (b + 1) // blocks
        fc = f0 * (f1 / f0) ** (b / max(1, blocks - 1))
        lo, hi = fc / (1 + 1 / (2 * q)), min(fc * (1 + 1 / (2 * q)), SR / 2 - 100)
        sos = signal.butter(1, [lo, hi], btype="band", fs=SR, output="sos")
        if zi is None:
            zi = np.zeros((sos.shape[0], 2))
        out[a:e], zi = signal.sosfilt(sos, x[a:e], zi=zi)
    return out


def norm(x, peak=1.0):
    m = np.max(np.abs(x)) + 1e-9
    return x / m * peak


def chirp(f0, f1, d, shape="exp"):
    t = tvec(d)
    if shape == "exp":
        f = f0 * (f1 / f0) ** (t / d)
    else:
        f = f0 + (f1 - f0) * t / d
    ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph)


# ---------------------------------------------------------------- efectos
def s_pop():
    d = 0.12
    x = chirp(420, 980, d) * env_ad(int(d * SR), 0.003, 0.035)
    x += 0.3 * hp(noise(d), 3000) * env_ad(int(d * SR), 0.001, 0.008)
    return norm(x, 0.5)


def s_whoosh(d=0.45, f0=500, f1=3500):
    n = noise(d)
    x = sweep_filter(n, f0, f1, q=1.2)
    t = tvec(d)
    e = np.sin(np.pi * np.clip(t / d, 0, 1)) ** 1.6
    return norm(x * e, 0.5)


def s_rumble(d=1.4):
    x = lp(noise(d), 140, 4) * env_ad(int(d * SR), 0.15, 0.6)
    return norm(x, 0.8)


def knock(f, d=0.12, bright=0.3):
    t = tvec(d)
    x = np.sin(2 * np.pi * f * t) * np.exp(-t / 0.03)
    x += bright * hp(noise(d), 1500) * np.exp(-t / 0.006)
    return x


def scatter(d, count, fn, decay_k=0.0):
    out = np.zeros(int(d * SR))
    for _ in range(count):
        p = rng.uniform(0, d * 0.85) if decay_k == 0 else min(d * 0.9, rng.exponential(d * decay_k))
        k = fn()
        i = int(p * SR)
        k = k[: len(out) - i]
        out[i:i + len(k)] += k * rng.uniform(0.4, 1.0)
    return out


def s_rocks():
    return norm(scatter(1.4, 14, lambda: knock(rng.uniform(250, 700), 0.1, 0.5)), 0.7)


def s_thud():
    d = 0.6
    t = tvec(d)
    f = 45 + 60 * np.exp(-t / 0.05)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.18)
    x += 0.5 * lp(noise(d), 400) * np.exp(-t / 0.05)
    return norm(x, 0.95)


def s_rise():
    d = 0.9
    w = s_whoosh(d, 300, 3000)
    t = tvec(d)
    tone = chirp(180, 520, d) * np.sin(np.pi * t / d) ** 2 * 0.25
    return norm(w + tone, 0.6)


def s_tension():
    d = 1.6
    t = tvec(d)
    x = sweep_filter(noise(d), 300, 2400, q=3) * (t / d) ** 1.5
    x += 0.35 * chirp(110, 220, d) * (t / d) ** 2 * (1 + 0.3 * np.sin(2 * np.pi * 7 * t))
    x *= np.clip((d - t) / 0.08, 0, 1)
    return norm(x, 0.5)


def s_crack():
    d = 0.9
    out = np.zeros(int(d * SR))
    for _ in range(9):
        i = int(rng.uniform(0, 0.12) * SR)
        c = hp(noise(0.012), 1800) * env_ad(int(0.012 * SR), 0.0005, 0.003)
        out[i:i + len(c)] += c * rng.uniform(0.5, 1)
    t = tvec(d)
    out += 0.5 * bp(noise(d), 300, 2500) * np.exp(-t / 0.12)
    out += 0.6 * np.sin(2 * np.pi * 60 * t) * np.exp(-t / 0.1)
    return norm(out, 1.0)


def s_fall():
    d = 1.0
    w = s_whoosh(d, 2200, 300)
    return norm(w, 0.6)


def s_impact():
    d = 2.2
    t = tvec(d)
    x = np.zeros(int(d * SR))
    th = s_thud()
    x[:len(th)] += th
    cr = s_crack()
    x[:len(cr)] += 0.5 * cr
    x += 0.7 * lp(noise(d), 180, 4) * np.exp(-t / 0.5)
    return norm(x, 1.0)


def s_debris():
    return norm(scatter(1.2, 30, lambda: knock(rng.uniform(400, 1400), 0.06, 0.8), decay_k=0.3), 0.55)


def s_rewind():
    d = 0.75
    t = tvec(d)
    f = 900 + 500 * np.sin(2 * np.pi * 9 * t) + 700 * (1 - t / d)
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * 0.25
    x += 0.5 * sweep_filter(noise(d), 4000, 900, q=2)
    x *= np.sin(np.pi * t / d) ** 0.8
    return norm(x, 0.5)


def s_creak():
    d = 0.9
    t = tvec(d)
    f = 140 + 30 * np.sin(2 * np.pi * 1.3 * t) + 8 * rng.standard_normal(len(t)).cumsum() / np.sqrt(len(t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    saw = 2 * ((ph / (2 * np.pi)) % 1) - 1
    pulses = (np.sin(2 * np.pi * 22 * t) > 0.2).astype(float)
    x = bp(saw * pulses, 200, 2500) * np.sin(np.pi * t / d)
    return norm(x, 0.5)


def s_clank():
    d = 1.0
    t = tvec(d)
    x = np.zeros(len(t))
    for f, dc, a in [(523, 0.5, 1.0), (1307, 0.3, 0.6), (2150, 0.2, 0.45), (3410, 0.12, 0.3), (4720, 0.08, 0.2)]:
        x += a * np.sin(2 * np.pi * f * t) * np.exp(-t / dc)
    x += 0.5 * hp(noise(d), 2500) * np.exp(-t / 0.004)
    return norm(x, 0.6)


def s_scrape():
    d = 1.3
    t = tvec(d)
    jit = np.clip(np.abs(lp(rng.standard_normal(len(t)), 30)) * 30, 0, 1.5)
    x = bp(noise(d), 700, 3000) * jit
    x += 0.8 * lp(noise(d), 160, 4)
    x *= np.sin(np.pi * np.clip(t / d, 0, 1)) ** 0.7
    return norm(x, 0.7)


def s_thunder():
    d = 4.0
    t = tvec(d)
    x = lp(noise(d), 260, 4) * np.exp(-t / 1.2) * (1 + 0.6 * np.abs(lp(rng.standard_normal(len(t)), 4)) * 6)
    cr = s_crack()
    x[:len(cr)] += 0.35 * cr
    return norm(x, 1.0)


def s_gravel():
    return norm(scatter(1.1, 90, lambda: knock(rng.uniform(1500, 4000), 0.025, 1.0)), 0.5)


def mallet(f, d=1.2, vel=1.0):
    t = tvec(d)
    x = np.sin(2 * np.pi * f * t) * np.exp(-t / 0.45)
    x += 0.35 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t / 0.08)
    x += 0.12 * np.sin(2 * np.pi * f * 9.2 * t) * np.exp(-t / 0.03)
    x *= np.clip(t / 0.003, 0, 1)
    return x * vel


def s_ding():
    out = np.zeros(int(1.2 * SR))
    for k, f in enumerate([1046.5, 1568.0]):
        m = mallet(f, 1.0, 0.8)
        i = int(k * 0.07 * SR)
        out[i:i + len(m)] += m[: len(out) - i]
    return norm(out, 0.45)


def s_error():
    d = 0.32
    t = tvec(d)
    x = np.zeros(len(t))
    for k in range(2):
        a = int(k * 0.15 * SR)
        tt = t[: len(t) - a]
        sq = np.sign(np.sin(2 * np.pi * 185 * tt)) * np.exp(-tt / 0.06)
        x[a:] += lp(sq, 1800)
    return norm(x, 0.35)


def s_success():
    out = np.zeros(int(2.4 * SR))
    for k, f in enumerate([523.25, 659.25, 783.99, 1046.5]):
        m = mallet(f, 1.6, 0.9)
        i = int(k * 0.09 * SR)
        out[i:i + len(m)] += m[: len(out) - i]
    t = np.arange(len(out)) / SR
    out += 0.08 * hp(noise(2.4), 6000) * np.exp(-t / 0.5)
    return norm(out, 0.6)


SYNTH = {
    "pop": s_pop, "rumble": s_rumble, "rocks": s_rocks, "rise": s_rise, "thud": s_thud, "tension": s_tension,
    "crack": s_crack, "fall": s_fall, "impact": s_impact, "debris": s_debris, "rewind": s_rewind,
    "creak": s_creak, "clank": s_clank, "scrape": s_scrape, "thunder": s_thunder, "gravel": s_gravel,
    "ding": s_ding, "error": s_error, "success": s_success, "whoosh": s_whoosh,
}


def place(buf, x, t0, gain):
    i = int(t0 * SR)
    if i >= len(buf) or i + len(x) <= 0:
        return
    if i < 0:
        x = x[-i:]
        i = 0
    x = x[: len(buf) - i]
    buf[i:i + len(x)] += x * gain


def sfx_track():
    buf = np.zeros(N)
    events = list(SFX)
    # pops de etiquetas, sonidos de insignias y transiciones de tarjetas (desde render.py)
    for lab in render.LABELS:
        events.append((lab[2] + 0.1, "pop", 0.25 if lab[2] >= T["resumen"] else 0.45))
    for b in render.BADGES:
        events.append((b[2] + 0.02, "ding" if b[1] == "green" else "error", 0.8))
    for c in render.CARDS[1:]:
        events.append((c[0] - 0.05, "whoosh", 0.35))
    cache = {}
    for t0, name, gain in events:
        if name not in cache or name in ("pop", "whoosh", "crack", "clank", "knock"):
            cache[name] = SYNTH[name]()
        place(buf, cache[name], t0, gain)
    # lluvia continua
    t = np.arange(N) / SR
    ra = np.array([rain_amt(x) for x in t[::480]])
    ra = np.interp(t, t[::480], ra)
    rain = bp(rng.standard_normal(N), 1200, 7000) * 0.22 + lp(rng.standard_normal(N), 500) * 0.25
    drops = np.zeros(N)
    idx = rng.integers(0, N, 2500)
    drops[idx] = rng.uniform(0.3, 1.0, len(idx))
    drops = hp(signal.lfilter([1], [1, -0.94], drops), 2000) * 0.5
    buf += (rain + drops) * ra * 0.55
    # chorro de agua de los lloraderos
    ja = np.array([jet_amt(x) for x in t[::480]])
    ja = np.interp(t, t[::480], ja)
    bub = bp(rng.standard_normal(N), 400, 2400) * (0.6 + 0.4 * np.sin(2 * np.pi * 9 * t + 3 * np.sin(2 * np.pi * 1.7 * t)))
    buf += bub * ja * 0.25
    return buf


# ---------------------------------------------------------------- musica
NOTE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def midi(name, octv):
    return 12 * (octv + 1) + NOTE[name]


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


CHORDS = [("C", ["C", "E", "G"]), ("G", ["G", "B", "D"]), ("A", ["A", "C", "E"]), ("F", ["F", "A", "C"])]


def music_track():
    bpm = 100
    beat = 60 / bpm
    bar = 4 * beat
    L = np.zeros(N)
    R = np.zeros(N)
    nbars = int(DUR / bar) + 2
    t_full = np.arange(N) / SR
    kick_on = ls("casa") - 0.4
    for b in range(nbars):
        root, tones = CHORDS[b % 4]
        t0 = b * bar
        # arpegio de marimba
        pattern = [0, 1, 2, 1, 2, 0, 1, 2]
        for k, pi in enumerate(pattern):
            name = tones[pi]
            m = midi(name, 5 if pi == 0 and k % 4 == 0 else 4) + (12 if k in (3, 6) else 0)
            vel = 0.55 if k % 2 == 0 else 0.38
            x = mallet(hz(m), 0.9, vel)
            pan = 0.35 if k % 2 else -0.35
            place(L, x, t0 + k * beat / 2, 0.5 * (1 - pan))
            place(R, x, t0 + k * beat / 2, 0.5 * (1 + pan))
        # colchon suave
        d = bar
        tt = tvec(d)
        pad = np.zeros(len(tt))
        for name in tones:
            f = hz(midi(name, 3))
            for det in (-0.6, 0.6):
                pad += np.sin(2 * np.pi * (f + det) * tt) + 0.25 * np.sin(2 * np.pi * 2 * (f + det) * tt)
        pad *= np.clip(tt / 0.4, 0, 1) * np.clip((d - tt) / 0.4, 0, 1) * 0.035
        place(L, pad, t0, 1.0)
        place(R, pad, t0, 1.0)
        # bajo
        for k in (0, 2.5):
            f = hz(midi(root, 2))
            dd = 0.9
            tt = tvec(dd)
            bass = (np.sin(2 * np.pi * f * tt) + 0.3 * np.sin(4 * np.pi * f * tt)) * np.exp(-tt / 0.5) * np.clip(tt / 0.01, 0, 1)
            if t0 + k * beat >= kick_on:
                place(L, bass * 0.32, t0 + k * beat, 1)
                place(R, bass * 0.32, t0 + k * beat, 1)
        # bateria suave
        if t0 >= kick_on - bar:
            for k in range(4):
                tb = t0 + k * beat
                if tb < kick_on:
                    continue
                if k in (0, 2):
                    dd = 0.35
                    tt = tvec(dd)
                    f = 48 + 70 * np.exp(-tt / 0.03)
                    kick = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / 0.12)
                    place(L, kick * 0.42, tb, 1)
                    place(R, kick * 0.42, tb, 1)
                else:
                    dd = 0.25
                    tt = tvec(dd)
                    sn = bp(rng.standard_normal(len(tt)), 900, 6000) * np.exp(-tt / 0.06) * 0.16
                    sn += np.sin(2 * np.pi * 190 * tt) * np.exp(-tt / 0.04) * 0.08
                    place(L, sn, tb, 1)
                    place(R, sn, tb, 1)
                hh = hp(rng.standard_normal(int(0.05 * SR)), 7000) * env_ad(int(0.05 * SR), 0.001, 0.015) * 0.07
                place(L, hh, tb + beat / 2, 0.8)
                place(R, hh, tb + beat / 2, 1.0)
    # reverb sencilla (IR de ruido decayente)
    ir_t = tvec(1.6)
    irL = rng.standard_normal(len(ir_t)) * np.exp(-ir_t / 0.35)
    irR = rng.standard_normal(len(ir_t)) * np.exp(-ir_t / 0.35)
    irL /= np.sqrt(np.sum(irL ** 2))
    irR /= np.sqrt(np.sum(irR ** 2))
    L = L + 0.35 * signal.fftconvolve(L, irL)[:N]
    R = R + 0.35 * signal.fftconvolve(R, irR)[:N]
    # automatizacion: mas bajo en los golpes, final con cierre
    g = np.ones(N)
    for t0, d, depth in [(T["tip"], 1.6, 0.75), (T["lluvia"], 1.5, 0.6), (T["deslizar"], 1.0, 0.4)]:
        g *= 1 - depth * np.exp(-((t_full - (t0 + d / 2)) / (d / 2)) ** 2)
    g *= np.clip((DUR + 0.3 - t_full) / 1.6, 0, 1)
    g *= np.clip(t_full / 0.3, 0, 1)
    return L * g, R * g


def main():
    voice, vsr = sf.read(os.path.join(BUILD, "voice_full.wav"), dtype="float64")
    voice = signal.resample_poly(voice, SR, vsr)
    voice = np.pad(voice, (0, max(0, N - len(voice))))[:N]
    voice = norm(voice, 0.89)
    # leve presencia en la voz
    voice = voice + 0.25 * hp(voice, 3500)
    voice = norm(voice, 0.89)

    musL, musR = music_track()
    sfx = sfx_track()

    # ducking de la musica con la voz
    env = np.abs(voice)
    env = signal.sosfilt(signal.butter(1, 6, fs=SR, output="sos"), env)
    env = env / (env.max() + 1e-9)
    duck = 1 - 0.55 * np.clip(env * 4, 0, 1)
    mus_level = 0.16 / (np.sqrt(np.mean(musL ** 2)) + 1e-9) * 0.25
    musL *= mus_level * duck
    musR *= mus_level * duck

    sfx = sfx * 0.42 * (1 - 0.4 * np.clip(env * 4, 0, 1))
    L = voice + musL + sfx
    R = voice + musR + sfx
    mix = np.stack([L, R], axis=1)
    peak = np.max(np.abs(mix))
    if peak > 0.98:
        mix *= 0.98 / peak
    sf.write(os.path.join(BUILD, "mix.wav"), mix.astype(np.float32), SR)
    sf.write(os.path.join(BUILD, "music_only.wav"), np.stack([musL, musR], 1).astype(np.float32), SR)
    sf.write(os.path.join(BUILD, "sfx_only.wav"), sfx.astype(np.float32), SR)
    print("mix ok", mix.shape[0] / SR, "s, peak", float(np.max(np.abs(mix))))


if __name__ == "__main__":
    main()
