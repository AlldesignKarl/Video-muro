"""Tiempos clave de la animacion, derivados del timeline de la voz en off.

Lo usan tanto el renderizador (render.py) como el mezclador de audio (audio.py),
asi imagen y sonido quedan sincronizados con lo que se dice.
"""
import json
import os
import re
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TL = json.load(open(os.path.join(ROOT, "build", "timeline.json"), encoding="utf-8"))
DUR = TL["duration"]
LINES = {l["id"]: l for l in TL["lines"]}


def _norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z]", "", s)


def ls(i):
    return LINES[i]["start"]


def le(i):
    return LINES[i]["end"]


def wt(i, word, n=0):
    k = 0
    for w in LINES[i]["words"]:
        if _norm(w["w"]).startswith(_norm(word)):
            if k == n:
                return w["t0"]
            k += 1
    raise KeyError((i, word))


def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def prog(t, a, d):
    if d <= 0:
        return 1.0 if t >= a else 0.0
    return clamp((t - a) / d)


def smooth(x):
    x = clamp(x)
    return x * x * (3 - 2 * x)


T = {}
T["house"] = wt("casa", "casa") - 0.3
T["talud"] = wt("casa", "talud") - 0.35
T["rocks"] = ls("muro") + 0.1
T["build"] = wt("muro", "construyes") - 0.1
T["press1"] = ls("empuje") + 0.15
T["empuje_lbl"] = wt("empuje2", "empuje")
T["crack1"] = wt("vuelco", "rompe") - 0.05
T["tip"] = wt("vuelco", "vuelca") - 0.15
T["tip_end"] = T["tip"] + 0.95
T["rewind1"] = T["tip_end"] + 0.6
T["rewind1_d"] = 0.7
T["zapata"] = wt("zapata", "pieza") - 0.1
T["zapata_land"] = T["zapata"] + 0.55
T["zapata_lbl"] = wt("zapata", "zapata")
T["puntera"] = wt("partes", "puntera") - 0.05
T["talon"] = wt("partes", "talon") - 0.05
T["peso"] = ls("peso")
T["pesa"] = wt("peso", "pesa") - 0.1
T["contra"] = wt("peso", "contrapeso") - 0.1
T["sujeta"] = wt("peso", "sujeta")
T["evita"] = wt("peso", "evita")
T["grieta"] = ls("grieta")
T["pantalla"] = wt("grieta", "pantalla") - 0.05
T["dobla"] = wt("grieta", "dobla") - 0.05
T["agrieta"] = wt("grieta", "agrieta")
T["acero"] = ls("acero")
T["varillas"] = wt("acero", "varillas") - 0.1
T["acero_ok"] = le("acero") - 0.2
T["desliza"] = ls("desliza")
T["deslizar"] = wt("desliza", "deslizar") - 0.1
T["rewind2"] = le("desliza") + 0.05
T["rewind2_d"] = 0.6
T["dentellon"] = wt("dentellon", "dentellon") - 0.15
T["clava"] = wt("dentellon", "clava") - 0.1
T["lluvia"] = ls("lluvia")
T["acumula"] = wt("lluvia", "acumula") - 0.2
T["presion"] = wt("lluvia", "presion")
T["grava"] = wt("lloraderos", "grava") - 0.2
T["tubos"] = wt("lloraderos", "tubos")
T["lloraderos_lbl"] = wt("lloraderos", "lloraderos")
T["salir"] = wt("lloraderos", "dejan") - 0.2
T["alivian"] = wt("lloraderos", "alivian")
T["resumen"] = ls("resumen")
T["r_zapata"] = wt("resumen", "zapata")
T["r_talon"] = wt("resumen", "talon")
T["r_acero"] = wt("resumen", "acero")
T["r_dentellon"] = wt("resumen", "dentellon")
T["r_lloraderos"] = wt("resumen", "lloraderos")
T["final"] = ls("final")
T["cta"] = ls("cta")
T["end"] = DUR


# ---- Curvas continuas compartidas por imagen y audio ----

def storm_amt(t):
    """0 = cielo despejado, 1 = tormenta."""
    a = smooth(prog(t, T["lluvia"] - 0.5, 1.2))
    b = 1 - smooth(prog(t, T["alivian"] + 0.4, 2.2))
    return a * b


def rain_amt(t):
    a = smooth(prog(t, T["lluvia"] - 0.2, 0.9))
    b = 1 - smooth(prog(t, T["alivian"] + 0.2, 1.8))
    return a * b


def water_level(t):
    """Nivel del agua detras del muro (coordenada y del mundo; mayor = mas bajo)."""
    base = 1215.0
    full = 880.0
    drained = 1152.0
    rise = smooth(prog(t, T["acumula"], 2.4))
    y = base + (full - base) * rise
    drop = smooth(prog(t, T["salir"] + 0.2, 3.2))
    y = y + (drained - y) * drop if t > T["salir"] else y
    gone = smooth(prog(t, T["resumen"] - 0.6, 1.2))
    return y + (base - y) * gone


def jet_amt(t):
    """Intensidad del chorro de los lloraderos (0..1)."""
    on = smooth(prog(t, T["salir"], 0.35))
    off = 1 - smooth(prog(t, T["salir"] + 3.6, 1.4))
    return on * off


SFX = []


def _sfx(t, name, gain=1.0):
    SFX.append((round(t, 3), name, gain))


_sfx(T["house"] + 0.05, "pop", 0.8)
_sfx(T["talud"], "rumble", 0.6)
_sfx(T["rocks"] + 0.2, "rocks", 0.7)
_sfx(T["build"], "rise", 0.8)
_sfx(T["build"] + 0.85, "thud", 0.9)
_sfx(T["press1"], "tension", 0.55)
_sfx(T["crack1"], "crack", 1.0)
_sfx(T["tip"] + 0.25, "fall", 0.55)
_sfx(T["tip_end"], "impact", 1.0)
_sfx(T["tip_end"] + 0.1, "debris", 0.7)
_sfx(T["rewind1"], "rewind", 0.7)
_sfx(T["zapata_land"], "thud", 1.0)
_sfx(T["contra"] + 0.4, "creak", 0.5)
_sfx(T["dobla"], "creak", 0.8)
_sfx(T["agrieta"], "crack", 0.8)
_sfx(T["varillas"] + 0.1, "clank", 0.7)
_sfx(T["varillas"] + 0.45, "clank", 0.55)
_sfx(T["varillas"] + 0.8, "clank", 0.45)
_sfx(T["deslizar"], "scrape", 0.9)
_sfx(T["rewind2"], "rewind", 0.6)
_sfx(T["dentellon"] + 0.45, "thud", 0.9)
_sfx(T["lluvia"] + 0.05, "thunder", 1.0)
_sfx(T["presion"], "tension", 0.6)
_sfx(T["grava"], "gravel", 0.8)
_sfx(T["final"], "success", 0.9)
