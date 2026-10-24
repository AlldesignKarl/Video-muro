"""Escena del muro de contencion: cielo, terreno, muro, casa y efectos (coordenadas del mundo).

Escala aproximada: 1 m = 100 px. El muro retiene ~3.9 m de tierra, la pantalla mide
0.35 m arriba y 0.60 m abajo, la zapata 3.4 m x 0.65 m, la casa es de una planta (2.8 m)
con puerta de 2.1 m. La luz del sol viene de arriba a la derecha.
"""
import math
import os
import random

import cairo
import numpy as np
from scipy import ndimage

from cues import (ROOT, T, clamp, jet_amt, le, ls, prog, rain_amt,  # noqa: F401
                  smooth, storm_amt, water_level)

W, H = 1080, 1920
FPS = 30
BUILD = os.path.join(ROOT, "build")

# ---------------------------------------------------------------- geometria (mundo)
YG = 1180.0            # borde frontal del suelo del lado de la casa
YT = 790.0             # nivel de la tierra contenida
BAND = 26.0            # profundidad aparente de la superficie (vista ligeramente desde arriba)
STEM_F, STEM_B = 500.0, 560.0      # cara frontal y cara trasera (abajo) de la pantalla
STEM_TOP, STEM_BOT = 780.0, 1210.0
TAPER = 25.0                        # la pantalla se adelgaza hacia arriba (0.60 m -> 0.35 m)
ZAP_L, ZAP_R, ZAP_T, ZAP_B = 420.0, 760.0, 1210.0, 1275.0
DEN_L, DEN_R, DEN_H = 530.0, 585.0, 58.0
GRAV_R = 612.0
GRAV_TOP = 822.0
TUBES_Y = [1140.0, 975.0]
TILT_MAX = math.radians(20)
HOOK_END = ls("casa") - 0.4
HB = YG - 15.0                      # base de la casa (sobre la franja de pasto)


def back_x(y):
    """Cara trasera (lado de la tierra) de la pantalla a la altura y."""
    y = min(max(y, STEM_TOP), STEM_BOT)
    return STEM_B - TAPER * (STEM_BOT - y) / (STEM_BOT - STEM_TOP)


# ---------------------------------------------------------------- utilidades
def hexc(h, a=1.0):
    h = h.lstrip("#")
    return (int(h[0:2], 16) / 255, int(h[2:4], 16) / 255, int(h[4:6], 16) / 255, a)


def mixc(c1, c2, x):
    return tuple(c1[i] + (c2[i] - c1[i]) * x for i in range(4))


def alpha(c, a):
    return (c[0], c[1], c[2], c[3] * a)


def lerp(a, b, x):
    return a + (b - a) * x


def lerp2(p, q, x):
    return (p[0] + (q[0] - p[0]) * x, p[1] + (q[1] - p[1]) * x)


def eio(x):
    x = clamp(x)
    return 4 * x * x * x if x < 0.5 else 1 - (-2 * x + 2) ** 3 / 2


def eout(x):
    x = clamp(x)
    return 1 - (1 - x) ** 3


def ein(x):
    x = clamp(x)
    return x * x * x


def eback(x, s=1.70158):
    x = clamp(x)
    return 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2


def window(t, a, b, fi=0.3, fo=0.3):
    return smooth(prog(t, a, fi)) * (1 - smooth(prog(t, b - fo, fo)))


def bez(p0, p1, p2, p3, u):
    v = 1 - u
    return (v ** 3 * p0[0] + 3 * v * v * u * p1[0] + 3 * v * u * u * p2[0] + u ** 3 * p3[0],
            v ** 3 * p0[1] + 3 * v * v * u * p1[1] + 3 * v * u * u * p2[1] + u ** 3 * p3[1])


def poly(ctx, pts, close=True):
    ctx.move_to(*pts[0])
    for p in pts[1:]:
        ctx.line_to(*p)
    if close:
        ctx.close_path()


def rrect(ctx, x, y, w, h, r):
    r = min(r, w / 2, h / 2)
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 1.5 * math.pi)
    ctx.close_path()


def setc(ctx, c):
    ctx.set_source_rgba(*c)


def ellipse(ctx, cx, cy, rx, ry):
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(rx, ry)
    ctx.arc(0, 0, 1, 0, 2 * math.pi)
    ctx.restore()


def polyline_partial(pts, f):
    """Porcion inicial (fraccion f de la longitud) de una polilinea."""
    if f >= 1:
        return pts
    segs = [math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
    total = sum(segs) * f
    out = [pts[0]]
    for i, s in enumerate(segs):
        if total >= s:
            out.append(pts[i + 1])
            total -= s
        else:
            if s > 0:
                out.append(lerp2(pts[i], pts[i + 1], total / s))
            break
    return out


def lin_grad(x0, y0, x1, y1, stops):
    g = cairo.LinearGradient(x0, y0, x1, y1)
    for o, c in stops:
        g.add_color_stop_rgba(o, *c)
    return g


# ---------------------------------------------------------------- paleta
C = {
    "sky_top": hexc("#5DA9E2"), "sky_bot": hexc("#DDF0FA"),
    "storm_top": hexc("#3A4654"), "storm_bot": hexc("#8592A0"),
    "grass": hexc("#6A9F3A"), "grass_d": hexc("#4A7A2A"), "grass_l": hexc("#8DBF55"),
    "soil2": hexc("#9B663A"),
    "conc_e": hexc("#4F565E"),
    "rebar": hexc("#C4532F"), "rebar_d": hexc("#4A1A10"),
    "red": hexc("#E8463A"), "green": hexc("#22B866"), "blue": hexc("#2D8CEB"),
    "yellow": hexc("#FFD23F"), "navy": hexc("#0E1A2B"), "ink": hexc("#14213A"), "white": hexc("#FFFFFF"),
}


# ---------------------------------------------------------------- texturas (ruido, generadas una vez)
def _vnoise(h, w, cell, rng):
    gh, gw = h // cell + 4, w // cell + 4
    z = ndimage.zoom(rng.random((gh, gw)), cell, order=3, mode="nearest")[:h, :w]
    return (z - z.mean()) / (z.std() + 1e-9)


def _surface(rgb):
    h, w, _ = rgb.shape
    a = np.empty((h, w, 4), np.uint8)
    rgb = np.clip(rgb, 0, 255).astype(np.uint8)
    a[..., 0], a[..., 1], a[..., 2], a[..., 3] = rgb[..., 2], rgb[..., 1], rgb[..., 0], 255
    stride = cairo.ImageSurface.format_stride_for_width(cairo.FORMAT_ARGB32, w)
    assert stride == 4 * w
    return cairo.ImageSurface.create_for_data(bytearray(a.tobytes()), cairo.FORMAT_ARGB32, w, h)


def _make_soil(rng):
    w, h = 1760, 1300
    y = np.arange(h)[:, None] + 740.0
    stops_y = [740, 790, 1180, 1480, 2040]
    cols = np.array([[184, 128, 74], [178, 124, 71], [152, 100, 57], [118, 75, 41], [70, 45, 25]], float)
    base = np.stack([np.interp(y[:, 0], stops_y, cols[:, c]) for c in range(3)], -1)[:, None, :]
    low = _vnoise(h, w, 90, rng)
    mid = _vnoise(h, w, 22, rng)
    fine = _vnoise(h, w, 4, rng)
    grain = rng.standard_normal((h, w))
    hue = _vnoise(h, w, 140, rng)
    strata = np.sin((y + 18 * low) / 34.0) * (y > 1220) * 0.035
    b = 1 + 0.06 * low + 0.05 * mid + 0.04 * fine + 0.05 * grain + strata
    img = base * b[..., None]
    img[..., 0] += 7 * hue
    img[..., 2] -= 5 * hue
    specks = rng.random((h, w))
    img[specks < 0.004] *= 0.62
    img[specks > 0.996] *= 1.25
    return _surface(img), (-320.0, 740.0)


def _make_concrete(rng):
    w, h = 460, 680
    low = _vnoise(h, w, 40, rng)
    mid = _vnoise(h, w, 9, rng)
    grain = rng.standard_normal((h, w))
    b = 1 + 0.03 * low + 0.025 * mid + 0.035 * grain
    img = np.ones((h, w, 3)) * np.array([192, 197, 202])[None, None, :] * b[..., None]
    voids = ndimage.binary_dilation(rng.random((h, w)) < 0.0012, iterations=1)
    img[voids] *= 0.72
    return _surface(img), (380.0, 715.0)


def _make_stucco(rng):
    w, h = 780, 340
    low = _vnoise(h, w, 60, rng)
    mid = _vnoise(h, w, 6, rng)
    grain = rng.standard_normal((h, w))
    b = 1 + 0.02 * low + 0.025 * mid + 0.03 * grain
    img = np.ones((h, w, 3)) * np.array([238, 226, 202])[None, None, :] * b[..., None]
    return _surface(img), (-420.0, 850.0)


def _load_textures():
    out = {}
    rng = np.random.default_rng(5)
    for name, fn in [("soil", _make_soil), ("conc", _make_concrete), ("stucco", _make_stucco)]:
        out[name] = fn(rng)
    return out


TEX = _load_textures()


def tex_pattern(name, matrix=None):
    surf, (x0, y0) = TEX[name]
    pat = cairo.SurfacePattern(surf)
    m = cairo.Matrix(x0=-x0, y0=-y0)
    if matrix is not None:
        inv = cairo.Matrix(*matrix)
        inv.invert()
        m = inv.multiply(m)
    pat.set_matrix(m)
    pat.set_extend(cairo.EXTEND_PAD)
    return pat


# ---------------------------------------------------------------- elementos aleatorios fijos
rnd = random.Random(7)
PEBBLES = []
for _ in range(650):
    x = rnd.uniform(-160, 1240)
    y = rnd.uniform(800, 1980)
    r = rnd.uniform(1.6, 4.8) if rnd.random() < 0.86 else rnd.uniform(5, 9)
    shade = rnd.choice([hexc("#6E4524"), hexc("#C59262"), hexc("#8A5A33"), hexc("#D3A574"), hexc("#5C3A1E"),
                        hexc("#9C948A")])
    PEBBLES.append((x, y, r, rnd.uniform(0.55, 0.9), rnd.uniform(0, math.pi), shade))
BLADES = {}
for row in ("front", "back"):
    BLADES[row] = [(x + rnd.uniform(-1.5, 1.5), rnd.uniform(5, 13) if row == "front" else rnd.uniform(3, 8),
                    rnd.random(), rnd.uniform(-2.5, 2.5)) for x in np.arange(-330, 1440, 4.2)]
TUFTS = [(rnd.uniform(-330, 1440), rnd.uniform(0.15, 0.85), rnd.uniform(4, 9), rnd.random()) for _ in range(380)]
GRAVEL = []
for _ in range(560):
    GRAVEL.append((rnd.uniform(STEM_B - 30, GRAV_R + 3), rnd.uniform(GRAV_TOP - 4, 1214), rnd.uniform(3.0, 6.2),
                   rnd.choice([hexc("#9AA1A8"), hexc("#B9BEC3"), hexc("#848B92"), hexc("#CFC6B4"), hexc("#A79C88"),
                               hexc("#6F757B")]),
                   rnd.uniform(0.7, 1.0), rnd.uniform(0, math.pi)))
GRAVEL.sort(key=lambda g: g[1])
DROPS = [(rnd.uniform(-200, 1300), rnd.uniform(0, 2000), rnd.uniform(0.6, 1.0)) for _ in range(300)]
SEEP = [(rnd.uniform(640, 1060), rnd.uniform(0, 1), rnd.uniform(0.5, 1.0)) for _ in range(45)]
DEBRIS = [(rnd.uniform(STEM_F - 10, STEM_B + 60), rnd.uniform(-30, 30), rnd.uniform(-260, -60), rnd.uniform(-180, 40),
           rnd.uniform(3, 8), rnd.random() < 0.6) for _ in range(26)]
CRACK_J = [(STEM_F, 1181), (507, 1175), (514, 1184), (522, 1177), (531, 1185), (539, 1176), (548, 1183),
           (back_x(1179), 1179)]


def _crack(y0, dxs):
    bx = back_x(y0)
    return [(bx + dx, y0 + dy) for dx, dy in dxs]


STEM_CRACKS = [
    _crack(1198, [(0, 0), (-11, -5), (-18, 1), (-27, -6), (-37, -1)]),
    _crack(1168, [(0, 0), (-10, -4), (-17, 2), (-26, -5), (-34, -1)]),
    _crack(1137, [(0, 0), (-9, -4), (-16, 2), (-24, -3)]),
    _crack(1105, [(0, 0), (-8, -3), (-15, 2)]),
]


# ---------------------------------------------------------------- estado del muro
class St:
    pass


def fall_curve(x):
    if x < 0.78:
        return (x / 0.78) ** 2
    return 1 - 0.07 * math.sin((x - 0.78) / 0.22 * math.pi)


def wall_state(t):
    s = St()
    hook = t < HOOK_END
    s.hook = hook
    gb = 1.0 if hook else eout(prog(t, T["build"], 0.75))
    s.stem_top = STEM_BOT - (STEM_BOT - STEM_TOP) * gb
    s.stem_vis = 1.0 if hook else (1.0 if t >= T["build"] else 0.0)
    s.broken = (not hook) and (T["crack1"] <= t < T["rewind1"] + T["rewind1_d"])
    s.crack_draw = eout(prog(t, T["crack1"], 0.35)) if s.broken else 0.0
    tip = TILT_MAX * fall_curve(prog(t, T["tip"], T["tip_end"] - T["tip"])) if t >= T["tip"] else 0.0
    s.tilt_up = 0.0 if hook else tip * (1 - eio(prog(t, T["rewind1"], T["rewind1_d"])))
    w = prog(t, T["contra"] + 0.25, 1.3)
    s.tilt_all = 0.0 if hook else math.radians(2.2) * math.sin(math.pi * w) * (1 if 0 < w < 1 else 0)
    s.defl = 0.0 if hook else 24 * eio(prog(t, T["dobla"], 0.6)) * (1 - eio(prog(t, T["varillas"] + 0.3, 0.8)))
    s.cracks = 0.0 if hook else eout(prog(t, T["agrieta"], 0.5)) * (1 - smooth(prog(t, T["varillas"] + 0.4, 0.6)))
    sl = -44 * eio(prog(t, T["deslizar"], 1.0)) * (1 - eio(prog(t, T["rewind2"], T["rewind2_d"])))
    jig = -4 * math.sin(math.pi * prog(t, T["clava"] + 0.2, 0.5)) if T["clava"] + 0.2 < t < T["clava"] + 0.7 else 0
    s.slide = 0.0 if hook else sl + jig
    pz = prog(t, T["zapata"], 0.55)
    s.zap = 1.0 if hook else smooth(pz * 2.5)
    s.zap_dy = 0.0 if hook else 150 * (1 - eout(pz)) + (-6 * math.sin(math.pi * prog(t, T["zapata_land"], 0.25)))
    s.den = 1.0 if hook else eback(prog(t, T["dentellon"], 0.5))
    s.xray = 0.0 if hook else max(window(t, T["acero"] - 0.15, T["desliza"] + 0.3, 0.5, 0.6),
                                  0.8 * smooth(prog(t, T["resumen"] - 0.3, 0.7)))
    s.rebar = 1.0 if hook else (eio(prog(t, T["varillas"] - 0.5, 1.4)) if t < T["resumen"] - 0.3 else 1.0)
    s.gravel = 1.0 if hook else eio(prog(t, T["grava"], 0.9))
    s.tubes = [1.0, 1.0] if hook else [eback(prog(t, T["tubos"], 0.35)), eback(prog(t, T["tubos"] + 0.25, 0.35))]
    s.talud = 1.0 if hook else eback(prog(t, T["talud"], 0.7), 1.2)
    s.morph = 1.0 if hook else eio(prog(t, T["build"] + 0.05, 0.85))
    return s


def wxf(x, y, s, upper=True):
    """Transforma un punto local del muro segun el estado (flexion, vuelco, inclinacion, deslizamiento)."""
    if y < STEM_BOT and STEM_F - 1 <= x <= STEM_B + 1:
        x += -s.defl * ((STEM_BOT - y) / (STEM_BOT - STEM_TOP)) ** 2
    if upper and s.tilt_up:
        a = s.tilt_up
        dx, dy = x - STEM_F, y - YG
        x = STEM_F + dx * math.cos(a) + dy * math.sin(a)
        y = YG - dx * math.sin(a) + dy * math.cos(a)
    if s.tilt_all:
        a = s.tilt_all
        dx, dy = x - ZAP_L, y - ZAP_B
        x = ZAP_L + dx * math.cos(a) + dy * math.sin(a)
        y = ZAP_B - dx * math.sin(a) + dy * math.cos(a)
    return x + s.slide, y


def _rot_about(px, py, a):
    return cairo.Matrix(x0=-px, y0=-py).multiply(cairo.Matrix.init_rotate(-a)).multiply(cairo.Matrix(x0=px, y0=py))


def wall_matrix(s, upper=True):
    """Parte rigida de wxf como matriz de cairo (para que las texturas sigan al muro)."""
    m = cairo.Matrix()
    if upper and s.tilt_up:
        m = m.multiply(_rot_about(STEM_F, YG, s.tilt_up))
    if s.tilt_all:
        m = m.multiply(_rot_about(ZAP_L, ZAP_B, s.tilt_all))
    return m.multiply(cairo.Matrix(x0=s.slide))


# ---------------------------------------------------------------- camara
CAM_KEYS = [
    (HOOK_END - 0.02, 0.04, 1.0, 540, 1010),
    (T["build"] - 0.5, 1.0, 1.14, 560, 1030),
    (T["rewind1"], 1.0, 1.3, 600, 1062),
    (T["lluvia"] - 0.5, 1.1, 1.2, 588, 1040),
    (T["resumen"] - 0.5, 1.1, 1.05, 565, 1048),
    (T["cta"] - 0.2, 2.5, 1.09, 565, 1048),
]


def camera(t):
    s, cx, cy = 1.075, 575, 1040
    if t < HOOK_END:
        s = 1.075 + 0.06 * smooth(prog(t, 0, HOOK_END))
    for t0, d, s1, x1, y1 in CAM_KEYS:
        if t >= t0:
            k = eio(prog(t, t0, d))
            s, cx, cy = lerp(s, s1, k), lerp(cx, x1, k), lerp(cy, y1, k)
    return s, cx, cy


def shake(t):
    ox = oy = 0.0
    for t0, amp, dec in [(T["tip_end"], 16, 9), (T["crack1"], 5, 14), (T["zapata_land"], 7, 12),
                         (T["agrieta"], 5, 12), (T["deslizar"] + 0.15, 4, 3), (T["lluvia"] + 0.05, 7, 6),
                         (T["dentellon"] + 0.45, 5, 12), (T["build"] + 0.85, 5, 12)]:
        if t >= t0:
            e = amp * math.exp(-(t - t0) * dec)
            ox += e * math.sin((t - t0) * 70)
            oy += e * math.cos((t - t0) * 53)
    if T["presion"] < t < T["salir"] + 1:
        ox += 1.6 * window(t, T["presion"], T["salir"] + 1, 0.3, 0.6) * math.sin(t * 91)
    return ox, oy


class Cam:
    def __init__(self, t):
        self.s, self.cx, self.cy = camera(t)
        self.ox, self.oy = shake(t)

    def apply(self, ctx):
        ctx.translate(540 + self.ox, 1010 + self.oy)
        ctx.scale(self.s, self.s)
        ctx.translate(-self.cx, -self.cy)

    def w2s(self, x, y):
        return (540 + self.ox + (x - self.cx) * self.s, 1010 + self.oy + (y - self.cy) * self.s)


# ---------------------------------------------------------------- cielo
CLOUD_PUFFS = [(-62, 10, 30), (-26, -12, 42), (20, -22, 46), (60, -2, 34), (90, 14, 24), (0, 12, 40)]


def cloud(ctx, x, y, sc, top, bot, a=1.0):
    def shape(grow):
        for dx, dy, r in CLOUD_PUFFS:
            ctx.new_sub_path()
            ctx.arc(x + dx * sc, y + dy * sc, (r + grow) * sc, 0, 2 * math.pi)
        rrect(ctx, x - (92 + grow) * sc, y + 4 * sc, (196 + 2 * grow) * sc, (36 + grow) * sc, (18 + grow) * sc)
    # borde difuso
    shape(4)
    setc(ctx, alpha(top, 0.1 * a))
    ctx.fill()
    shape(0)
    ctx.set_source(lin_grad(0, y - 70 * sc, 0, y + 45 * sc, [(0, alpha(top, a)), (1, alpha(bot, a))]))
    ctx.fill()
    # brillo superior derecho
    for dx, dy, r in CLOUD_PUFFS[1:4]:
        rg = cairo.RadialGradient(x + (dx + r * 0.3) * sc, y + (dy - r * 0.35) * sc, 0,
                                  x + (dx + r * 0.3) * sc, y + (dy - r * 0.35) * sc, r * 0.8 * sc)
        rg.add_color_stop_rgba(0, 1, 1, 1, 0.45 * a)
        rg.add_color_stop_rgba(1, 1, 1, 1, 0)
        ctx.set_source(rg)
        ctx.arc(x + (dx + r * 0.3) * sc, y + (dy - r * 0.35) * sc, r * 0.8 * sc, 0, 2 * math.pi)
        ctx.fill()


def draw_sky(ctx, t, cam):
    st = storm_amt(t)
    ctx.rectangle(0, 0, W, H)
    ctx.set_source(lin_grad(0, 0, 0, 1300, [(0, mixc(C["sky_top"], C["storm_top"], st)),
                                            (0.75, mixc(hexc("#B5DDF4"), hexc("#76838F"), st)),
                                            (1, mixc(C["sky_bot"], C["storm_bot"], st))]))
    ctx.fill()
    sx, sy = 885 - (cam.cx - 560) * 0.2, 640 + (cam.cy - 1040) * 0.15
    a = 1 - st
    if a > 0.01:
        rg = cairo.RadialGradient(sx, sy, 20, sx, sy, 360)
        rg.add_color_stop_rgba(0, 1, 0.95, 0.72, 0.6 * a)
        rg.add_color_stop_rgba(0.25, 1, 0.93, 0.7, 0.22 * a)
        rg.add_color_stop_rgba(1, 1, 0.93, 0.7, 0)
        ctx.set_source(rg)
        ctx.arc(sx, sy, 360, 0, 2 * math.pi)
        ctx.fill()
        setc(ctx, hexc("#FFF4C9", a))
        ctx.arc(sx, sy, 44, 0, 2 * math.pi)
        ctx.fill()
    top = mixc(hexc("#FFFFFF"), hexc("#A4AEB8"), st)
    bot = mixc(hexc("#D3DEE8"), hexc("#7D8894"), st)
    for x0, y, sc, sp in [(120, 625, 0.85, 9), (520, 595, 0.65, 6), (900, 700, 0.55, 11), (330, 160, 0.8, 7),
                          (820, 120, 0.7, 5)]:
        x = (x0 + sp * t + 200) % (W + 400) - 200
        cloud(ctx, x - (cam.cx - 560) * 0.15, y, sc, top, bot)
    if st > 0.01:
        for i, (x0, y, sc) in enumerate([(80, 560, 1.6), (380, 610, 1.9), (700, 570, 1.7), (1000, 600, 1.8),
                                         (230, 690, 1.3), (860, 680, 1.4), (540, 520, 1.5)]):
            yy = y - (1 - st) * 160
            cloud(ctx, x0 + math.sin(t * 0.3 + i) * 12, yy, sc, hexc("#5A6672"), hexc("#323B45"), 0.95 * st)


def draw_hills(ctx, t):
    st = storm_amt(t)
    yb = YG - BAND + 2
    far = mixc(hexc("#A9CDB2"), hexc("#7D8C88"), st)
    setc(ctx, far)
    ctx.move_to(-400, yb)
    for x in range(-400, 1500, 20):
        ctx.line_to(x, 1045 + 30 * math.sin(x / 170.0) + 14 * math.sin(x / 61.0 + 1))
    ctx.line_to(1500, yb)
    ctx.close_path()
    ctx.fill()
    # arboles lejanos sobre la loma
    tree = mixc(hexc("#9CC3A3"), hexc("#73837E"), st)
    ctx.move_to(-400, yb)
    for x in range(-400, 1500, 6):
        ycr = 1045 + 30 * math.sin(x / 170.0) + 14 * math.sin(x / 61.0 + 1)
        bump = 5 + 4 * abs(math.sin(x / 9.0)) + 3 * abs(math.sin(x / 23.0 + 1.3))
        ctx.line_to(x, ycr - bump)
    ctx.line_to(1500, yb)
    ctx.close_path()
    setc(ctx, tree)
    ctx.fill()
    setc(ctx, far)
    ctx.move_to(-400, yb)
    for x in range(-400, 1500, 20):
        ctx.line_to(x, 1049 + 30 * math.sin(x / 170.0) + 14 * math.sin(x / 61.0 + 1))
    ctx.line_to(1500, yb)
    ctx.close_path()
    ctx.fill()
    near = mixc(hexc("#86B97C"), hexc("#61715F"), st)
    ctx.move_to(-400, yb)
    for x in range(-400, 1500, 20):
        ctx.line_to(x, 1108 + 18 * math.sin(x / 120.0 + 2) + 7 * math.sin(x / 43.0))
    ctx.line_to(1500, yb)
    ctx.close_path()
    ctx.set_source(lin_grad(0, 1090, 0, yb, [(0, near), (1, mixc(near, hexc("#5E8F4F"), 0.5))]))
    ctx.fill()
    # bruma del horizonte
    ctx.rectangle(-400, 980, 1900, yb - 980)
    ctx.set_source(lin_grad(0, 980, 0, yb, [(0, (1, 1, 1, 0)), (1, (1, 1, 1, 0.18 * (1 - st)))]))
    ctx.fill()


# ---------------------------------------------------------------- tierra
NB, NQ = 16, 10
SLOPE = [(370, YG), (470, 1090), (600, 860), (720, YT)]


def soil_boundary(t, s):
    """Contorno izquierdo de la tierra contenida: NB+1 puntos subiendo + NQ puntos de superficie."""
    face, slump, slope = [], [], []
    for k in range(NB + 1):
        u = k / NB
        y = YG - u * (YG - YT)
        face.append(wxf(back_x(y), y, s))
        slope.append(bez(*SLOPE, u))
    for k in range(1, NQ + 1):
        u = k / NQ
        face.append(lerp2(face[NB], (820, YT), u))
        slope.append(lerp2(slope[NB], (820, YT), u))
    pts = [lerp2(slope[i], face[i], s.morph) for i in range(len(face))]
    if s.tilt_up > 0:
        f = s.tilt_up / TILT_MAX
        for k in range(NB + 1):
            y = YG - (k / NB) * 0.8 * (YG - YT)
            slump.append(wxf(back_x(y), y, s))
        p0 = slump[-1]
        for k in range(1, NQ + 1):
            u = k / NQ
            slump.append(bez(p0, (p0[0] + 60, p0[1] - 10), (700, YT + 40), (820, YT), u))
        pts = [lerp2(pts[i], slump[i], f) for i in range(len(pts))]
    g = s.talud
    return [(x, YG - (YG - y) * g) if y < YG else (x, y) for x, y in pts]


def soil_path(ctx, bnd, s):
    ctx.move_to(-400, 2400)
    ctx.line_to(-400, YG)
    ctx.line_to(bnd[0][0], YG)
    for p in bnd:
        ctx.line_to(*p)
    ctx.line_to(1500, YG - (YG - YT) * s.talud)
    ctx.line_to(1500, 2400)
    ctx.close_path()


def surface_pts(s, bnd):
    xf = lerp(SLOPE[0][0], STEM_F + s.slide, s.morph) if s.stem_vis else SLOPE[0][0]
    return [(-400, YG), (xf, YG)] + bnd + [(1500, bnd[-1][1])]


def draw_soil(ctx, t, s, bnd):
    soil_path(ctx, bnd, s)
    ctx.set_source(tex_pattern("soil"))
    ctx.fill_preserve()
    ctx.save()
    ctx.clip()
    for x, y, r, e, rot, col in PEBBLES:
        if y < ZAP_B and x > STEM_B - 30:
            x += s.slide * clamp((860 - x) / 300)
        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(rot)
        ctx.scale(1, e)
        setc(ctx, hexc("#2E1C0E", 0.35))
        ctx.arc(0.8, 1.2, r, 0, 2 * math.pi)
        ctx.fill()
        setc(ctx, col)
        ctx.arc(0, 0, r, 0, 2 * math.pi)
        ctx.fill()
        setc(ctx, hexc("#FFFFFF", 0.18))
        ctx.arc(r * 0.25, -r * 0.3, r * 0.42, 0, 2 * math.pi)
        ctx.fill()
        ctx.restore()
    # suelo organico mas oscuro bajo el pasto
    sp = surface_pts(s, bnd)
    for wdt, a in [(60, 0.12), (30, 0.16), (10, 0.18)]:
        poly(ctx, sp, False)
        ctx.set_line_width(wdt)
        setc(ctx, hexc("#3F2810", a))
        ctx.stroke()
    # tierra humeda (oscura) cuando llueve
    st = storm_amt(t)
    if st > 0.01:
        setc(ctx, hexc("#24160A", 0.22 * st))
        ctx.paint()
    # oclusion ambiental alrededor del concreto
    parts = []
    if s.stem_vis:
        parts += stem_polys(s)
    if s.zap > 0.05:
        parts.append(zap_poly(s))
        if s.den > 0.05:
            parts.append(den_poly(s))
    for p in parts:
        for wdt, a in [(44, 0.05), (26, 0.07), (12, 0.1)]:
            poly(ctx, p)
            ctx.set_line_width(wdt)
            setc(ctx, hexc("#1E1208", a))
            ctx.stroke()
    ctx.restore()


def _blades(ctx, pts, row, yoff, a, dark):
    for i in range(len(pts) - 1):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        if x1 <= x0 + 0.5 or abs(y1 - y0) > 1.6 * (x1 - x0):
            continue
        for bx, bh, r, lean in BLADES[row]:
            if x0 <= bx < x1:
                y = y0 + (y1 - y0) * (bx - x0) / (x1 - x0) + yoff
                c = C["grass_l"] if r < 0.3 else (C["grass_d"] if r > 0.8 else C["grass"])
                if dark:
                    c = mixc(c, hexc("#2F5A1E"), 0.45)
                setc(ctx, alpha(c, a))
                ctx.move_to(bx - 2.2, y)
                ctx.line_to(bx + lean, y - bh)
                ctx.line_to(bx + 2.2, y)
                ctx.close_path()
                ctx.fill()


def draw_bands(ctx, t, s, bnd):
    """Franja superior del terreno (pasto visto ligeramente desde arriba) con sombras proyectadas."""
    sp = surface_pts(s, bnd)
    back = [(x, y - BAND) for x, y in sp]
    st = storm_amt(t)
    poly(ctx, sp + list(reversed(back)))
    setc(ctx, mixc(hexc("#6E9F3E"), hexc("#4D6B33"), st))
    ctx.fill()
    # mitad trasera mas oscura (profundidad)
    mid = [(x, y - BAND * 0.55) for x, y in sp]
    poly(ctx, mid + list(reversed(back)))
    setc(ctx, hexc("#2F5A1E", 0.28))
    ctx.fill()
    # matas de pasto dentro de la franja
    for tx, f, th, r in TUFTS:
        for i in range(len(sp) - 1):
            (x0, y0), (x1, y1) = sp[i], sp[i + 1]
            if x0 <= tx < x1 and abs(y1 - y0) < 1.6 * (x1 - x0):
                y = y0 + (y1 - y0) * (tx - x0) / (x1 - x0) - BAND * f
                setc(ctx, alpha(C["grass_l"] if r < 0.5 else C["grass_d"], 0.8))
                ctx.move_to(tx - 2, y)
                ctx.line_to(tx + 1, y - th)
                ctx.line_to(tx + 2.5, y)
                ctx.close_path()
                ctx.fill()
                break
    # parte desmoronada (vuelco): tierra suelta en lugar de pasto
    f = s.tilt_up / TILT_MAX if s.tilt_up else 0.0
    if f > 0.01:
        seg = bnd[:]
        poly(ctx, seg + [(x, y - BAND) for x, y in reversed(seg)])
        setc(ctx, alpha(hexc("#8E5E34"), min(1, f * 3)))
        ctx.fill()
    if f > 0.3:
        lines = [sp[:2], [(820, bnd[-1][1]), sp[-1]]]
    else:
        lines = [sp]
    for ln in lines:
        _blades(ctx, [(x, y - BAND) for x, y in ln], "back", 0, 0.9, True)
    # sombra del muro sobre el pasto (el sol viene de la derecha)
    if s.stem_vis:
        h = (STEM_BOT - s.stem_top) / (STEM_BOT - STEM_TOP)
        xw = STEM_F + s.slide
        L = 150 * h + 160 * (s.tilt_up / TILT_MAX if s.tilt_up else 0)
        poly(ctx, [(xw + 2, YG), (xw + 2, YG - BAND), (xw - L, YG - BAND), (xw - L * 0.45, YG)])
        ctx.set_source(lin_grad(xw, 0, xw - L, 0, [(0, hexc("#0D1F0A", 0.6)), (0.7, hexc("#0D1F0A", 0.25)),
                                                     (1, hexc("#0D1F0A", 0.0))]))
        ctx.fill()
    # borde frontal (corte del terreno)
    poly(ctx, sp, False)
    ctx.set_line_width(3)
    setc(ctx, hexc("#3A2A12", 0.55))
    ctx.stroke()
    for ln in lines:
        _blades(ctx, ln, "front", 1, 1.0, False)


# ---------------------------------------------------------------- muro
def stem_outline(top, bot):
    n = 14
    front = [(STEM_F, bot - (bot - top) * k / n) for k in range(n + 1)]
    back = [(back_x(top + (bot - top) * k / n), top + (bot - top) * k / n) for k in range(n + 1)]
    return front, back


def stem_polys(s):
    top = s.stem_top
    if not s.broken:
        front, back = stem_outline(top, STEM_BOT)
        return [[wxf(x, y, s) for x, y in front + back]]
    front, back = stem_outline(top, YG)
    upper = [wxf(x, y, s, True) for x, y in front + back] + [wxf(x, y, s, True) for x, y in reversed(CRACK_J)]
    stub = [wxf(x, y, s, False) for x, y in [(STEM_F, STEM_BOT)] + CRACK_J + [(STEM_B, STEM_BOT)]]
    return [stub, upper]


def zap_poly(s):
    dy = s.zap_dy
    pts = [(ZAP_L, ZAP_T + dy), (ZAP_R, ZAP_T + dy), (ZAP_R, ZAP_B + dy), (ZAP_L, ZAP_B + dy)]
    return [wxf(x, y, s) for x, y in pts]


def den_poly(s):
    h = DEN_H * s.den
    pts = [(DEN_L, ZAP_B - 2), (DEN_R, ZAP_B - 2), (DEN_R, ZAP_B + h), (DEN_L, ZAP_B + h)]
    return [wxf(x, y, s) for x, y in pts]


def fill_concrete(ctx, pts, a, matrix, light=1.0):
    if len(pts) < 3 or a <= 0.01:
        return
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    ctx.save()
    poly(ctx, pts)
    ctx.clip()
    ctx.set_source(tex_pattern("conc", matrix))
    ctx.paint_with_alpha(a)
    if light != 1.0:
        setc(ctx, (1, 1, 1, (light - 1) * a) if light > 1 else (0, 0, 0, (1 - light) * a))
        ctx.paint()
    # biselado: luz arriba-derecha, sombra abajo-izquierda
    poly(ctx, pts)
    ctx.set_line_width(9)
    ctx.set_source(lin_grad(max(xs), min(ys), min(xs), max(ys),
                            [(0, (1, 1, 1, 0.5 * a)), (0.5, (1, 1, 1, 0.0)), (1, (0, 0, 0, 0.32 * a))]))
    ctx.stroke()
    ctx.restore()
    poly(ctx, pts)
    ctx.set_line_width(2.2)
    ctx.set_line_join(cairo.LINE_JOIN_ROUND)
    setc(ctx, alpha(C["conc_e"], a))
    ctx.stroke()


REBAR_PATHS = [
    [(back_x(792) - 9, 792), (back_x(1210) - 9, 1210), (back_x(1210) - 9, 1262), (662, 1262)],  # principal (tension)
    [(509, 792), (509, 1262), (438, 1262)],                                                    # cara frontal
    [(430, 1244), (430, 1266), (750, 1266), (750, 1244)],                                     # parrilla inferior
    [(430, 1219), (750, 1219)],                                                                # parrilla superior
]
REBAR_DEN = [(539, 1232), (539, 1326), (576, 1326), (576, 1232)]
REBAR_DOTS = [(back_x(y) - 14.5, y) for y in range(812, 1200, 25)] + [(514.5, y) for y in range(812, 1200, 25)] + \
    [(x, 1260.5) for x in range(446, 746, 25)] + [(x, 1224.5) for x in list(range(446, 496, 25)) + list(range(571, 746, 25))]


def draw_rebar(ctx, s, a):
    if a <= 0.01:
        return
    f = s.rebar
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    ctx.set_line_join(cairo.LINE_JOIN_ROUND)
    paths = list(REBAR_PATHS)
    if s.den > 0.95:
        paths.append(REBAR_DEN)
    for i, p in enumerate(paths):
        fi = clamp(f * 1.25 - i * 0.08)
        if fi <= 0:
            continue
        pts = [wxf(x, y, s) for x, y in polyline_partial(p, fi)]
        for wdt, col in [(6.2, alpha(C["rebar_d"], a)), (3.8, alpha(C["rebar"], a)), (1.1, hexc("#FFB59A", 0.8 * a))]:
            poly(ctx, pts, close=False)
            ctx.set_line_width(wdt)
            setc(ctx, col)
            ctx.stroke()
    da = a * clamp((f - 0.6) / 0.4)
    for x, y in REBAR_DOTS:
        x, y = wxf(x, y, s)
        setc(ctx, alpha(C["rebar_d"], da))
        ctx.arc(x, y, 3.6, 0, 2 * math.pi)
        ctx.fill()
        setc(ctx, alpha(C["rebar"], da))
        ctx.arc(x, y, 2.3, 0, 2 * math.pi)
        ctx.fill()


def draw_wall(ctx, t, s):
    if not s.stem_vis and s.zap <= 0:
        return
    a = 1 - 0.58 * s.xray
    if s.zap > 0:
        za = a * s.zap
        if s.den > 0.01:
            fill_concrete(ctx, den_poly(s), za, wall_matrix(s), 0.94)
        fill_concrete(ctx, zap_poly(s), za, wall_matrix(s), 0.96)
    if s.stem_vis:
        polys = stem_polys(s)
        if s.broken and s.tilt_up > 0.001:
            lo = [wxf(x, y, s, False) for x, y in CRACK_J]
            hi = [wxf(x, y, s, True) for x, y in reversed(CRACK_J)]
            poly(ctx, lo + hi)
            setc(ctx, hexc("#2B2F35"))
            ctx.fill()
        for i, p in enumerate(polys):
            fill_concrete(ctx, p, a, wall_matrix(s, upper=(i == len(polys) - 1)))
        # cara superior de la pantalla (iluminada por el sol)
        p1 = wxf(STEM_F, s.stem_top, s)
        p2 = wxf(back_x(s.stem_top), s.stem_top, s)
        top = [p1, p2, (p2[0], p2[1] - BAND), (p1[0], p1[1] - BAND)]
        ctx.save()
        poly(ctx, top)
        ctx.clip()
        ctx.set_source(tex_pattern("conc", wall_matrix(s)))
        ctx.paint_with_alpha(a)
        setc(ctx, (1, 1, 1, 0.3 * a))
        ctx.paint()
        ctx.restore()
        poly(ctx, top)
        ctx.set_line_width(2)
        setc(ctx, alpha(C["conc_e"], a))
        ctx.stroke()
    if s.broken and s.crack_draw > 0:
        pts = [wxf(x, y, s, False) for x, y in polyline_partial(list(reversed(CRACK_J)), s.crack_draw)]
        poly(ctx, pts, False)
        ctx.set_line_width(3.5)
        setc(ctx, hexc("#24282D"))
        ctx.stroke()
    if s.cracks > 0.01:
        for i, cr in enumerate(STEM_CRACKS):
            f = clamp(s.cracks * 1.6 - i * 0.2)
            if f <= 0:
                continue
            pts = [wxf(x, y, s) for x, y in polyline_partial(cr, f)]
            for wdt, col in [(5.5, hexc("#FFFFFF", 0.35 * min(1, s.cracks * 1.5))),
                             (3.6, hexc("#24282D", min(1, s.cracks * 1.5)))]:
                poly(ctx, pts, False)
                ctx.set_line_width(wdt)
                ctx.set_line_join(cairo.LINE_JOIN_MITER)
                setc(ctx, col)
                ctx.stroke()
    if s.xray > 0.01:
        parts = []
        if s.stem_vis:
            parts += stem_polys(s)
        if s.zap > 0:
            parts.append(zap_poly(s))
            if s.den > 0.01:
                parts.append(den_poly(s))
        for p in parts:
            poly(ctx, p)
            setc(ctx, hexc("#E4EEF6", 0.42 * s.xray))
            ctx.fill()
    draw_rebar(ctx, s, s.xray)


def draw_gravel(ctx, s):
    if s.gravel <= 0:
        return
    ytop = 1214 - (1214 - GRAV_TOP) * s.gravel
    ytop_draw = max(ytop, GRAV_TOP)
    left = [wxf(back_x(y), y, s) for y in np.linspace(ytop_draw, 1214, 8)]
    ctx.save()
    poly(ctx, [(GRAV_R + s.slide, ytop_draw)] + left[:1] + left[1:] + [(GRAV_R + s.slide, 1214)])
    ctx.clip()
    setc(ctx, hexc("#7D766B"))
    ctx.paint()
    for x, y, r, col, e, rot in GRAVEL:
        if y < ytop - 8:
            continue
        ctx.save()
        ctx.translate(x + s.slide, y)
        ctx.rotate(rot)
        ctx.scale(1, e)
        setc(ctx, hexc("#3E3A35", 0.85))
        ctx.arc(0.6, 0.9, r + 1.1, 0, 2 * math.pi)
        ctx.fill()
        setc(ctx, col)
        ctx.arc(0, 0, r, 0, 2 * math.pi)
        ctx.fill()
        setc(ctx, hexc("#FFFFFF", 0.38))
        ctx.arc(r * 0.25, -r * 0.35, r * 0.38, 0, 2 * math.pi)
        ctx.fill()
        ctx.restore()
    # sombra interior junto a la tierra
    ctx.rectangle(GRAV_R - 10 + s.slide, 780, 10, 450)
    ctx.set_source(lin_grad(GRAV_R - 10 + s.slide, 0, GRAV_R + s.slide, 0, [(0, (0, 0, 0, 0)), (1, (0, 0, 0, 0.25))]))
    ctx.fill()
    ctx.restore()


def draw_water(ctx, t, s, bnd):
    yw = water_level(t)
    if yw > 1212:
        return
    ctx.save()
    soil_path(ctx, bnd, s)
    ctx.clip()
    x0 = STEM_F + 8
    ctx.move_to(x0, 1330)
    for x in range(int(x0), 1520, 12):
        ctx.line_to(x, yw + 3.5 * math.sin(x / 26.0 + t * 3.2))
    ctx.line_to(1520, 1330)
    ctx.close_path()
    g = cairo.LinearGradient(0, yw, 0, 1330)
    g.add_color_stop_rgba(0, 0.14, 0.55, 0.95, 0.5)
    g.add_color_stop_rgba(clamp((1215 - yw) / (1330 - yw)), 0.14, 0.55, 0.95, 0.38)
    g.add_color_stop_rgba(1, 0.14, 0.55, 0.95, 0.0)
    ctx.set_source(g)
    ctx.fill()
    ctx.move_to(x0, yw)
    for x in range(int(x0), 1520, 12):
        ctx.line_to(x, yw + 3.5 * math.sin(x / 26.0 + t * 3.2))
    ctx.set_line_width(3.5)
    setc(ctx, hexc("#9AD3FF", 0.9))
    ctx.stroke()
    for i in range(28):
        bx = 600 + (i * 97) % 520
        ph = (t * 0.35 + i * 0.137) % 1
        by = 1270 - ph * (1270 - yw)
        setc(ctx, hexc("#D6EEFF", 0.55 * (1 - ph)))
        ctx.arc(bx + math.sin(t * 2 + i) * 4, by, 2.6, 0, 2 * math.pi)
        ctx.fill()
    ctx.restore()


def draw_seep(ctx, t):
    a = window(t, T["lluvia"] + 0.2, T["salir"], 0.6, 0.8)
    if a <= 0.01:
        return
    yw = water_level(t)
    for x, ph, sp in SEEP:
        u = (t * 0.55 * sp + ph) % 1
        y = YT + 10 + u * (min(yw, 1200) - YT - 10)
        setc(ctx, hexc("#4FB0FF", 0.75 * a * (1 - u * 0.5)))
        ctx.move_to(x, y - 6)
        ctx.curve_to(x + 4, y, x + 3.5, y + 4, x, y + 4)
        ctx.curve_to(x - 3.5, y + 4, x - 4, y, x, y - 6)
        ctx.fill()


def draw_tubes(ctx, t, s):
    yw = water_level(t)
    ja = jet_amt(t)
    for i, ty in enumerate(TUBES_Y):
        g = s.tubes[i]
        if g <= 0.01:
            continue
        x0, y0 = wxf(STEM_F - 6, ty + 4, s)
        x1, y1 = wxf(back_x(ty) + 12, ty, s)
        ctx.save()
        ctx.translate((x0 + x1) / 2, (y0 + y1) / 2)
        ctx.scale(g, g)
        ctx.rotate(math.atan2(y1 - y0, x1 - x0))
        L = math.dist((x0, y0), (x1, y1))
        rrect(ctx, -L / 2, -7, L, 14, 3)
        ctx.set_source(lin_grad(0, -7, 0, 7, [(0, hexc("#FFFFFF")), (0.5, hexc("#E3E8EC")), (1, hexc("#AEB7BE"))]))
        ctx.fill_preserve()
        ctx.set_line_width(1.8)
        setc(ctx, hexc("#56616B"))
        ctx.stroke()
        flowing = ja > 0.05 and yw < ty + 4
        rrect(ctx, -L / 2 + 2.5, -3.6, L - 5, 7.2, 2)
        setc(ctx, hexc("#2E8FE8") if flowing else hexc("#2A3138"))
        ctx.fill()
        if flowing:
            ctx.set_line_width(2.2)
            ctx.set_dash([8, 10], -t * 120)
            setc(ctx, hexc("#BFE6FF", 0.9))
            ctx.move_to(L / 2 - 3, 0)
            ctx.line_to(-L / 2 + 3, 0)
            ctx.stroke()
            ctx.set_dash([])
        ctx.restore()


def draw_jets(ctx, t, s):
    ja = jet_amt(t)
    if ja <= 0.01:
        return
    yw = water_level(t)
    yland = YG - 10
    for ty in TUBES_Y:
        head = clamp((ty + 4 - yw) / 160)
        if head <= 0.02:
            continue
        x0, y0 = wxf(STEM_F - 6, ty + 4, s)
        v = 110 + 160 * math.sqrt(head)
        g = 950
        for k in range(40):
            tt = ((t * 1.6 + k / 40.0) % 1.0) * 1.2
            x = x0 - v * tt
            y = y0 + 0.5 * g * tt * tt
            if y > yland:
                continue
            setc(ctx, hexc("#4AA8F5", 0.85 * ja * head ** 0.3))
            ctx.arc(x, y, 3.2 + 1.0 * math.sin(k), 0, 2 * math.pi)
            ctx.fill()
        tl = math.sqrt(2 * max(1, yland - y0) / g)
        xs = x0 - v * tl
        for k in range(3):
            ph = (t * 2.2 + k / 3) % 1
            ctx.save()
            ctx.translate(xs, yland)
            ctx.scale(1, 0.35)
            ctx.arc(0, 0, 5 + ph * 20, 0, 2 * math.pi)
            ctx.restore()
            ctx.set_line_width(2.2)
            setc(ctx, hexc("#7DC4FF", 0.6 * (1 - ph) * ja * head ** 0.3))
            ctx.stroke()


# ---------------------------------------------------------------- casa (escala real: 1 m = 100 px)
HX0, HX1 = -360.0, 345.0
HTOP = HB - 280.0            # alero
WIN = (-70.0, HB - 210.0, 50.0, HB - 100.0)
DOOR = (150.0, HB - 212.0, 245.0, HB)


def draw_window(ctx, x0, y0, x1, y1):
    w, h = x1 - x0, y1 - y0
    setc(ctx, hexc("#000000", 0.25))
    ctx.rectangle(x0 - 3, y0 - 3, w + 6, h + 6)
    ctx.fill()
    setc(ctx, hexc("#F5F5F2"))
    ctx.rectangle(x0, y0, w, h)
    ctx.fill()
    gx0, gy0, gx1, gy1 = x0 + 8, y0 + 8, x1 - 8, y1 - 8
    ctx.rectangle(gx0, gy0, gx1 - gx0, gy1 - gy0)
    ctx.set_source(lin_grad(0, gy0, 0, gy1, [(0, hexc("#D4ECF8")), (0.55, hexc("#8FB9D2")), (1, hexc("#5F8AA6"))]))
    ctx.fill()
    # cortina al fondo
    setc(ctx, hexc("#EFE4D2", 0.7))
    ctx.rectangle(gx0, gy0, 16, gy1 - gy0)
    ctx.fill()
    # reflejos
    ctx.save()
    ctx.rectangle(gx0, gy0, gx1 - gx0, gy1 - gy0)
    ctx.clip()
    setc(ctx, hexc("#FFFFFF", 0.28))
    poly(ctx, [(gx0 + 30, gy1), (gx0 + 70, gy0), (gx0 + 88, gy0), (gx0 + 48, gy1)])
    ctx.fill()
    setc(ctx, hexc("#FFFFFF", 0.16))
    poly(ctx, [(gx0 + 60, gy1), (gx0 + 100, gy0), (gx0 + 106, gy0), (gx0 + 66, gy1)])
    ctx.fill()
    # sombra interior del marco (recuadro)
    ctx.rectangle(gx0, gy0, gx1 - gx0, 14)
    ctx.set_source(lin_grad(0, gy0, 0, gy0 + 14, [(0, (0, 0, 0, 0.35)), (1, (0, 0, 0, 0))]))
    ctx.fill()
    ctx.restore()
    setc(ctx, hexc("#F5F5F2"))
    ctx.rectangle((x0 + x1) / 2 - 3, gy0, 6, gy1 - gy0)
    ctx.rectangle(gx0, gy0 + (gy1 - gy0) * 0.36, gx1 - gx0, 5)
    ctx.fill()
    # alfeizar
    setc(ctx, hexc("#E2DED6"))
    ctx.rectangle(x0 - 10, y1, w + 20, 9)
    ctx.fill()
    ctx.rectangle(x0 - 10, y1 + 9, w + 20, 12)
    ctx.set_source(lin_grad(0, y1 + 9, 0, y1 + 21, [(0, (0, 0, 0, 0.3)), (1, (0, 0, 0, 0))]))
    ctx.fill()


def draw_door(ctx, x0, y0, x1, y1):
    setc(ctx, hexc("#F3F2EE"))
    ctx.rectangle(x0 - 9, y0 - 9, x1 - x0 + 18, y1 - y0 + 9)
    ctx.fill()
    ctx.rectangle(x0, y0, x1 - x0, y1 - y0)
    ctx.set_source(lin_grad(x0, 0, x1, 0, [(0, hexc("#5E3920")), (1, hexc("#7A4B2A"))]))
    ctx.fill()
    rr = random.Random(3)
    for _ in range(18):
        gx = rr.uniform(x0 + 3, x1 - 3)
        setc(ctx, hexc("#3E2412", 0.18))
        ctx.set_line_width(1)
        ctx.move_to(gx, y0 + 2)
        ctx.curve_to(gx + 2, y0 + 70, gx - 2, y0 + 140, gx + 1, y1 - 2)
        ctx.stroke()
    pw, ph = (x1 - x0 - 30) / 2, (y1 - y0 - 50) / 3
    for c in range(2):
        for r in range(3):
            px = x0 + 10 + c * (pw + 10)
            py = y0 + 12 + r * (ph + 13)
            ctx.rectangle(px, py, pw, ph)
            setc(ctx, hexc("#000000", 0.08))
            ctx.fill()
            ctx.set_line_width(2)
            setc(ctx, hexc("#FFFFFF", 0.22))
            ctx.move_to(px + pw, py)
            ctx.line_to(px + pw, py + ph)
            ctx.line_to(px, py + ph)
            ctx.stroke()
            setc(ctx, hexc("#000000", 0.35))
            ctx.move_to(px, py + ph)
            ctx.line_to(px, py)
            ctx.line_to(px + pw, py)
            ctx.stroke()
    ctx.rectangle(x0, y0, x1 - x0, 16)
    ctx.set_source(lin_grad(0, y0, 0, y0 + 16, [(0, (0, 0, 0, 0.4)), (1, (0, 0, 0, 0))]))
    ctx.fill()
    setc(ctx, hexc("#D9B45A"))
    ctx.arc(x1 - 13, (y0 + y1) / 2 + 8, 4.5, 0, 2 * math.pi)
    ctx.fill()
    ctx.rectangle(x1 - 24, (y0 + y1) / 2 + 5, 12, 5)
    ctx.fill()


def draw_house(ctx, t):
    g = 1.0 if t < HOOK_END else eback(prog(t, T["house"], 0.5))
    if g <= 0.01:
        return
    st = storm_amt(t)
    ctx.save()
    ctx.translate(150, HB)
    ctx.scale(g, g)
    ctx.translate(-150, -HB)
    # sombra de contacto sobre el pasto
    ctx.rectangle(HX0 - 20, HB - 6, HX1 - HX0 + 50, 16)
    ctx.set_source(lin_grad(0, HB - 6, 0, HB + 10, [(0, hexc("#0D1F0A", 0.45)), (1, hexc("#0D1F0A", 0))]))
    ctx.fill()
    # fachada (estuco)
    ctx.rectangle(HX0, HTOP, HX1 - HX0, HB - HTOP)
    ctx.set_source(tex_pattern("stucco"))
    ctx.fill()
    ctx.rectangle(HX0, HTOP, HX1 - HX0, HB - HTOP)
    ctx.set_source(lin_grad(HX0, 0, HX1, 0, [(0, (0, 0, 0, 0.1)), (0.8, (0, 0, 0, 0.0)), (1, (1, 1, 1, 0.08))]))
    ctx.fill()
    # zocalo de piedra
    zy = HB - 38
    ctx.rectangle(HX0, zy, HX1 - HX0, 38)
    ctx.set_source(lin_grad(0, zy, 0, HB, [(0, hexc("#A39E95")), (1, hexc("#837E76"))]))
    ctx.fill()
    ctx.set_line_width(1.5)
    setc(ctx, hexc("#5F5A53", 0.6))
    ctx.move_to(HX0, zy + 19)
    ctx.line_to(HX1, zy + 19)
    ctx.stroke()
    for k, x in enumerate(np.arange(HX0, HX1, 36)):
        off = 18 if k % 2 else 0
        ctx.move_to(x + off, zy)
        ctx.line_to(x + off, zy + 19)
        ctx.move_to(x + 9 - off / 2, zy + 19)
        ctx.line_to(x + 9 - off / 2, HB)
    ctx.stroke()
    setc(ctx, hexc("#C9C5BD"))
    ctx.rectangle(HX0, zy - 4, HX1 - HX0, 5)
    ctx.fill()
    draw_window(ctx, *WIN)
    draw_door(ctx, *DOOR)
    # escalon
    setc(ctx, hexc("#C9C6BF"))
    ctx.rectangle(DOOR[0] - 16, HB - 3, DOOR[2] - DOOR[0] + 32, 10)
    ctx.fill()
    setc(ctx, hexc("#FFFFFF", 0.5))
    ctx.rectangle(DOOR[0] - 16, HB - 3, DOOR[2] - DOOR[0] + 32, 2)
    ctx.fill()
    # lampara
    lx, ly = 278, HB - 228
    glow = 0.18 + 0.6 * st
    rg = cairo.RadialGradient(lx, ly + 8, 2, lx, ly + 8, 70)
    rg.add_color_stop_rgba(0, 1, 0.85, 0.5, glow)
    rg.add_color_stop_rgba(1, 1, 0.85, 0.5, 0)
    ctx.set_source(rg)
    ctx.arc(lx, ly + 8, 70, 0, 2 * math.pi)
    ctx.fill()
    setc(ctx, hexc("#2C2C2C"))
    rrect(ctx, lx - 7, ly - 6, 14, 26, 3)
    ctx.fill()
    setc(ctx, hexc("#FFE3A1", 0.6 + 0.4 * st))
    ctx.rectangle(lx - 4, ly, 8, 14)
    ctx.fill()
    # bajante de lluvia
    setc(ctx, hexc("#9AA2A9"))
    ctx.rectangle(HX1 - 22, HTOP + 4, 10, zy - HTOP - 4)
    ctx.fill()
    setc(ctx, hexc("#FFFFFF", 0.35))
    ctx.rectangle(HX1 - 15, HTOP + 4, 2.5, zy - HTOP - 4)
    ctx.fill()
    # sombra del alero sobre la fachada
    ctx.rectangle(HX0, HTOP, HX1 - HX0, 48)
    ctx.set_source(lin_grad(0, HTOP, 0, HTOP + 48, [(0, (0, 0, 0, 0.42)), (1, (0, 0, 0, 0))]))
    ctx.fill()
    # techo de teja
    roof = [(HX1 + 47, HTOP - 4), (HX1 - 107, HTOP - 150), (HX0 - 400, HTOP - 150), (HX0 - 400, HTOP - 4)]
    # chimenea (detras del faldon)
    cx0, cx1 = 30, 84
    ctx.rectangle(cx0, HTOP - 212, cx1 - cx0, 120)
    ctx.set_source(lin_grad(cx0, 0, cx1, 0, [(0, hexc("#8C4630")), (1, hexc("#B05C3E"))]))
    ctx.fill()
    ctx.set_line_width(1.2)
    setc(ctx, hexc("#5E2E1E", 0.5))
    for k, y in enumerate(np.arange(HTOP - 212, HTOP - 92, 10)):
        ctx.move_to(cx0, y)
        ctx.line_to(cx1, y)
        off = 9 if k % 2 else 0
        for x in np.arange(cx0 + off, cx1, 18):
            ctx.move_to(x, y)
            ctx.line_to(x, y + 10)
    ctx.stroke()
    setc(ctx, hexc("#6C6E70"))
    ctx.rectangle(cx0 - 6, HTOP - 222, cx1 - cx0 + 12, 12)
    ctx.fill()
    ctx.save()
    poly(ctx, roof)
    ctx.clip()
    ctx.set_source(lin_grad(0, HTOP - 150, 0, HTOP, [(0, hexc("#C9694A")), (1, hexc("#9E4730"))]))
    ctx.paint()
    for k, y in enumerate(np.arange(HTOP - 4, HTOP - 160, -15)):
        ctx.rectangle(-800, y - 4, 1400, 4)
        setc(ctx, hexc("#6E2C1A", 0.45))
        ctx.fill()
        setc(ctx, hexc("#FFFFFF", 0.1))
        ctx.rectangle(-800, y - 15, 1400, 2)
        ctx.fill()
        off = 12 if k % 2 else 0
        ctx.set_line_width(1.2)
        setc(ctx, hexc("#6E2C1A", 0.35))
        for x in np.arange(-800 + off, 600, 24):
            ctx.move_to(x, y - 15)
            ctx.line_to(x, y - 4)
        ctx.stroke()
    ctx.restore()
    # caballete y limatesa
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    ctx.set_line_width(9)
    setc(ctx, hexc("#86361F"))
    ctx.move_to(HX0 - 400, HTOP - 150)
    ctx.line_to(HX1 - 107, HTOP - 150)
    ctx.line_to(HX1 + 47, HTOP - 4)
    ctx.stroke()
    ctx.set_line_width(2.5)
    setc(ctx, hexc("#E08A68", 0.6))
    ctx.move_to(HX0 - 400, HTOP - 153)
    ctx.line_to(HX1 - 109, HTOP - 153)
    ctx.line_to(HX1 + 44, HTOP - 7)
    ctx.stroke()
    # canalon
    ctx.rectangle(HX0 - 410, HTOP - 6, HX1 + 52 - (HX0 - 410), 12)
    ctx.set_source(lin_grad(0, HTOP - 6, 0, HTOP + 6, [(0, hexc("#E4E8EB")), (1, hexc("#8C949B"))]))
    ctx.fill()
    if st > 0.01:
        setc(ctx, hexc("#FFD56B", 0.4 * st))
        ctx.rectangle(WIN[0] + 8, WIN[1] + 8, WIN[2] - WIN[0] - 16, WIN[3] - WIN[1] - 16)
        ctx.fill()
    ctx.restore()


def bush(ctx, x, base, sc, t, a=1.0):
    sway = math.sin(t * 1.3 + x) * 1.2 + storm_amt(t) * math.sin(t * 6 + x) * 3
    ellipse(ctx, x - 26 * sc, base + 1, 52 * sc, 7 * sc)
    setc(ctx, hexc("#0D1F0A", 0.3 * a))
    ctx.fill()
    for dx, dy, r in [(-30, -20, 26), (30, -22, 28), (0, -36, 34), (-14, -50, 22), (18, -46, 20)]:
        cx, cy, rr = x + (dx + sway * (-dy / 50)) * sc, base + dy * sc, r * sc
        rg = cairo.RadialGradient(cx + rr * 0.35, cy - rr * 0.4, rr * 0.1, cx, cy, rr)
        rg.add_color_stop_rgba(0, *hexc("#94C760", a))
        rg.add_color_stop_rgba(0.55, *hexc("#5A9638", a))
        rg.add_color_stop_rgba(1, *hexc("#2E5E22", a))
        ctx.set_source(rg)
        ctx.arc(cx, cy, rr, 0, 2 * math.pi)
        ctx.fill()


def draw_bushes(ctx, t, s):
    g = s.talud
    if g <= 0.02:
        return
    base = YG - (YG - YT) * g - BAND * 0.45
    for x, sc in [(905, 1.0), (1010, 0.8), (848, 0.5)]:
        ctx.save()
        ctx.translate(x, base)
        ctx.scale(min(1, g), min(1, g))
        bush(ctx, 0, 0, sc, t)
        ctx.restore()


def draw_front_bush(ctx, t):
    g = 1.0 if t < HOOK_END else eback(prog(t, T["house"] + 0.15, 0.5))
    if g <= 0.01:
        return
    ctx.save()
    ctx.translate(372, YG - 9)
    ctx.scale(g, g)
    bush(ctx, 0, 0, 0.62, t)
    ctx.restore()


def draw_rocks(ctx, t, s):
    if t < T["rocks"] or t > T["build"] + 0.6:
        return
    a = 1 - smooth(prog(t, T["build"], 0.5))
    for i in range(3):
        t0 = T["rocks"] + i * 0.28
        if t < t0:
            continue
        u = ein(prog(t, t0, 0.9))
        r = [20, 15, 12][i]
        stop = [402, 384, 362][i]
        if u < 1:
            p = bez(*SLOPE, 0.85 - 0.85 * u)
            p = (p[0], YG - (YG - p[1]) * s.talud - BAND * 0.5)
            dist = u * 420
        else:
            k = eout(prog(t, t0 + 0.9, 0.7))
            p = (lerp(SLOPE[0][0], stop, k), YG - BAND * 0.5)
            dist = 420 + k * (SLOPE[0][0] - stop)
        ctx.save()
        ctx.translate(p[0], p[1] - r)
        ellipse(ctx, -r * 0.5, r * 0.95, r * 1.1, r * 0.25)
        setc(ctx, hexc("#0D1F0A", 0.3 * a))
        ctx.fill()
        ctx.rotate(-dist / r)
        pts = [(math.cos(a2) * r * (0.85 + 0.15 * math.sin(a2 * 3 + i)), math.sin(a2) * r * (0.85 + 0.15 * math.cos(a2 * 2 + i)))
               for a2 in [k * math.pi / 5 for k in range(10)]]
        poly(ctx, pts)
        rg = cairo.RadialGradient(r * 0.3, -r * 0.4, 1, 0, 0, r * 1.1)
        rg.add_color_stop_rgba(0, *hexc("#B3AA9E", a))
        rg.add_color_stop_rgba(1, *hexc("#5E564D", a))
        ctx.set_source(rg)
        ctx.fill_preserve()
        ctx.set_line_width(1.5)
        setc(ctx, hexc("#3E3832", a))
        ctx.stroke()
        ctx.restore()


def draw_debris(ctx, t, s):
    if not (T["tip"] < t < T["rewind1"] + 0.4):
        return
    a = 1 - smooth(prog(t, T["rewind1"], 0.35))
    tt = t - (T["tip"] + 0.45)
    if tt < 0:
        return
    for x0, y0, vx, vy, r, soil in DEBRIS:
        x = x0 - 70 + vx * tt * 0.9
        y = 840 + y0 + vy * tt + 0.5 * 1500 * tt * tt
        y = min(y, YG - BAND * 0.4 - r)
        setc(ctx, alpha(hexc("#8A5A33") if soil else hexc("#A9AFB5"), a))
        ctx.arc(x, y, r, 0, 2 * math.pi)
        ctx.fill()
    k = eout(prog(t, T["tip"] + 0.5, 0.8))
    ctx.move_to(390, YG + 1)
    ctx.curve_to(410, YG - 34 * k, 470, YG - 52 * k, 500, YG - 24 * k)
    ctx.line_to(500, YG + 1)
    ctx.close_path()
    ctx.set_source(lin_grad(0, YG - 52, 0, YG, [(0, alpha(hexc("#A87443"), a)), (1, alpha(hexc("#7A4E2A"), a))]))
    ctx.fill()
    d = prog(t, T["tip_end"] - 0.05, 1.2)
    if 0 < d < 1:
        for k2 in range(7):
            ang = k2 / 7 * math.pi
            rr = 18 + d * 70
            setc(ctx, hexc("#D9C3A0", 0.45 * (1 - d) * a))
            ctx.arc(400 + math.cos(ang) * d * 90, YG - 20 - math.sin(ang) * d * 50, rr * 0.6, 0, 2 * math.pi)
            ctx.fill()


# ---------------------------------------------------------------- flechas y resaltados
def arrow(ctx, x0, y0, x1, y1, col, w=10, head=22, outline=None):
    ang = math.atan2(y1 - y0, x1 - x0)
    L = math.dist((x0, y0), (x1, y1))
    if L < 2:
        return
    head = min(head, L * 0.6)
    ctx.save()
    ctx.translate(x0, y0)
    ctx.rotate(ang)
    pts = [(0, -w / 2), (L - head, -w / 2), (L - head, -head * 0.62), (L, 0), (L - head, head * 0.62),
           (L - head, w / 2), (0, w / 2)]
    poly(ctx, pts)
    if outline:
        ctx.set_line_width(5)
        ctx.set_line_join(cairo.LINE_JOIN_ROUND)
        setc(ctx, outline)
        ctx.stroke_preserve()
    setc(ctx, col)
    ctx.fill()
    ctx.restore()


PRESS_WINDOWS = [
    (T["press1"], T["tip"] + 0.55, 0.01, 0.35),
    (T["contra"] - 0.25, le("peso") + 0.35, 0.01, 0.4),
    (T["grieta"] + 0.05, le("lloraderos") + 0.25, 0.01, 0.5),
]


def press_state(t):
    for a, b, fi, fo in PRESS_WINDOWS:
        if a <= t <= b:
            return a, 1 - smooth(prog(t, b - fo, fo))
    return None, 0.0


def draw_pressure(ctx, t, s):
    start, vis = press_state(t)
    if start is None or vis <= 0.01:
        return
    n = 8
    lmax = 150
    pulse = 1 + 0.045 * math.sin(t * 2 * math.pi * 1.4)
    ytop = YT + 18
    ybot = STEM_BOT - 18
    pts = []
    tri_g = eout(prog(t, start, 0.6))
    for k in range(n):
        y = ytop + (ybot - ytop) * k / (n - 1)
        bx, by = wxf(back_x(y), y, s)
        pts.append((bx + 6, by))
    top_b = wxf(back_x(YT), YT, s)
    bot_b = wxf(STEM_B, STEM_BOT, s)
    poly(ctx, [(top_b[0] + 6, top_b[1]), (bot_b[0] + 6 + lmax * 1.1 * tri_g, bot_b[1]), (bot_b[0] + 6, bot_b[1])])
    setc(ctx, hexc("#FF5A4E", 0.16 * vis))
    ctx.fill()
    yw = water_level(t)
    kw = 0.42
    lens = []
    for k in range(n):
        y = ytop + (ybot - ytop) * k / (n - 1)
        frac = (y - YT) / (STEM_BOT - YT)
        g = eout(prog(t, start + k * 0.07, 0.4))
        l1 = (24 + lmax * frac) * g * pulse * vis
        l2 = kw * max(0.0, y - yw) * g * pulse * vis
        lens.append((l1, l2))
    wa = [(pts[k][0] + l1, pts[k][1]) for k, (l1, l2) in enumerate(lens) if l2 > 1]
    wb = [(pts[k][0] + l1 + l2, pts[k][1]) for k, (l1, l2) in enumerate(lens) if l2 > 1]
    if len(wa) >= 2:
        poly(ctx, wa + list(reversed(wb)))
        setc(ctx, hexc("#3A9BEF", 0.25 * vis))
        ctx.fill()
    for k, (l1, l2) in enumerate(lens):
        hx, hy = pts[k]
        if l2 > 4:
            arrow(ctx, hx + l1 + l2, hy, hx, hy, alpha(C["blue"], vis), w=9, head=20, outline=hexc("#FFFFFF", 0.85 * vis))
        if l1 > 4:
            arrow(ctx, hx + l1, hy, hx, hy, alpha(C["red"], vis), w=9, head=20,
                  outline=None if l2 > 4 else hexc("#FFFFFF", 0.85 * vis))


def draw_weight_block(ctx, t, s):
    a = window(t, T["pesa"] - 0.1, le("peso") + 0.3, 0.35, 0.4)
    if a <= 0.01:
        return
    pts = [wxf(back_x(YT + 2) + 3, YT + 2, s), wxf(ZAP_R, YT + 2, s), wxf(ZAP_R, ZAP_T - 2, s),
           wxf(STEM_B + 3, ZAP_T - 2, s)]
    x1 = pts[1][0]
    y0, y1 = pts[0][1], pts[2][1]
    ctx.save()
    poly(ctx, pts)
    setc(ctx, hexc("#2D8CEB", 0.22 * a))
    ctx.fill_preserve()
    ctx.clip_preserve()
    ctx.set_line_width(3)
    ctx.set_dash([12, 9], -t * 30)
    setc(ctx, hexc("#FFFFFF", 0.95 * a))
    ctx.stroke()
    ctx.set_dash([])
    ctx.set_line_width(2)
    setc(ctx, hexc("#FFFFFF", 0.22 * a))
    for k in range(-20, 40):
        xx = pts[0][0] + k * 22
        ctx.move_to(xx, y1)
        ctx.line_to(xx + (y1 - y0), y0)
    ctx.stroke()
    ctx.restore()
    bob = math.sin(t * 5) * 4
    for k, xx in enumerate([x1 - 66, x1 - 22]):
        gk = eout(prog(t, T["pesa"] + k * 0.08, 0.45))
        if gk <= 0:
            continue
        ya = y0 + 30
        yb = ya + 175 * gk
        arrow(ctx, xx, ya + bob, xx, yb + bob, alpha(C["blue"], a), w=15, head=32, outline=hexc("#FFFFFF", a))


def draw_highlight(ctx, t, s):
    items = [
        (window(t, T["puntera"], T["talon"] + 0.2, 0.2, 0.3),
         [(ZAP_L, ZAP_T), (STEM_F, ZAP_T), (STEM_F, ZAP_B), (ZAP_L, ZAP_B)]),
        (window(t, T["talon"], T["peso"] + 0.4, 0.2, 0.4),
         [(STEM_B, ZAP_T), (ZAP_R, ZAP_T), (ZAP_R, ZAP_B), (STEM_B, ZAP_B)]),
        (window(t, T["pantalla"], T["dobla"] + 0.2, 0.2, 0.3),
         [(STEM_F, STEM_TOP), (back_x(STEM_TOP), STEM_TOP), (STEM_B, STEM_BOT), (STEM_F, STEM_BOT)]),
        (window(t, T["dentellon"] + 0.3, T["clava"] + 0.1, 0.2, 0.3),
         [(DEN_L, ZAP_B), (DEN_R, ZAP_B), (DEN_R, ZAP_B + DEN_H), (DEN_L, ZAP_B + DEN_H)]),
    ]
    for a, pts in items:
        if a <= 0.01:
            continue
        pul = 0.5 + 0.5 * math.sin(t * 9)
        pp = [wxf(x, y, s) for x, y in pts]
        poly(ctx, pp)
        setc(ctx, hexc("#FFD23F", (0.35 + 0.2 * pul) * a))
        ctx.fill_preserve()
        ctx.set_line_width(5)
        setc(ctx, hexc("#FFB800", a))
        ctx.stroke()


def draw_slide_marks(ctx, t, s):
    a = window(t, T["deslizar"], T["rewind2"] + 0.1, 0.2, 0.3)
    if a <= 0.01:
        return
    y = ZAP_B + 22
    k = eout(prog(t, T["deslizar"], 0.5))
    arrow(ctx, ZAP_R - 40 + s.slide, y + 8, ZAP_R - 40 - 300 * k + s.slide, y + 8, alpha(C["red"], a), w=14, head=30,
          outline=hexc("#FFFFFF", a))
    ctx.set_line_width(3)
    for i in range(5):
        setc(ctx, hexc("#3B2412", 0.5 * a))
        ctx.move_to(ZAP_L + 20 + i * 60 + s.slide, ZAP_B + 4)
        ctx.line_to(ZAP_L + 20 + i * 60 + 0.2 * s.slide, ZAP_B + 4)
        ctx.stroke()


def draw_passive(ctx, t, s):
    a = window(t, T["clava"], le("dentellon") + 0.5, 0.3, 0.4)
    if a <= 0.01:
        return
    for k, y in enumerate([ZAP_B + 14, ZAP_B + 32, ZAP_B + 50]):
        g = eout(prog(t, T["clava"] + k * 0.08, 0.35))
        x1 = DEN_L - 4 + s.slide
        arrow(ctx, x1 - 70 * g, y, x1, y, alpha(C["green"], a), w=9, head=18, outline=hexc("#FFFFFF", a))


# ---------------------------------------------------------------- efectos de pantalla
def draw_rain(ctx, t):
    a = rain_amt(t)
    st = storm_amt(t)
    if st > 0.01:
        setc(ctx, hexc("#0B1622", 0.18 * st))
        ctx.paint()
    if a > 0.01:
        ctx.set_line_width(2.2)
        ctx.set_line_cap(cairo.LINE_CAP_ROUND)
        n = int(len(DROPS) * a)
        for i in range(n):
            x0, y0, sp = DROPS[i]
            y = (y0 + t * 1500 * sp) % 2000 - 40
            x = (x0 - t * 260 * sp) % 1300 - 110
            setc(ctx, hexc("#D8ECFF", 0.5 * sp))
            ctx.move_to(x, y)
            ctx.line_to(x - 8, y + 34 * sp)
            ctx.stroke()
    d = t - (T["lluvia"] + 0.05)
    if 0 < d < 0.5:
        f = math.exp(-d * 9) * (0.6 + 0.4 * (1 if d < 0.08 or 0.16 < d < 0.22 else 0))
        setc(ctx, hexc("#FFFFFF", 0.55 * f))
        ctx.paint()


def draw_light(ctx, t):
    """Calidez del sol desde arriba a la derecha (se apaga con la tormenta)."""
    a = 1 - storm_amt(t)
    if a <= 0.01:
        return
    rg = cairo.RadialGradient(1000, 450, 50, 1000, 450, 1500)
    rg.add_color_stop_rgba(0, 1, 0.9, 0.65, 0.12 * a)
    rg.add_color_stop_rgba(1, 1, 0.9, 0.65, 0)
    ctx.set_source(rg)
    ctx.paint()


def draw_rewind(ctx, t):
    for t0, d in [(T["rewind1"], T["rewind1_d"]), (T["rewind2"], T["rewind2_d"])]:
        a = window(t, t0 - 0.05, t0 + d + 0.1, 0.1, 0.15)
        if a <= 0.01:
            continue
        setc(ctx, hexc("#0E1A2B", 0.12 * a))
        ctx.paint()
        ctx.set_line_width(2)
        for y in range(0, H, 9):
            setc(ctx, hexc("#FFFFFF", 0.05 * a))
            ctx.move_to(0, y + (t * 300) % 9)
            ctx.line_to(W, y + (t * 300) % 9)
            ctx.stroke()
        cx, cy = 540, 980
        rrect(ctx, cx - 96, cy - 58, 192, 116, 30)
        setc(ctx, hexc("#0E1A2B", 0.75 * a))
        ctx.fill()
        setc(ctx, hexc("#FFFFFF", a))
        for ox in (-38, 8):
            poly(ctx, [(cx + ox + 34, cy - 30), (cx + ox + 34, cy + 30), (cx + ox - 8, cy)])
            ctx.fill()


def draw_flash(ctx, t):
    d = abs(t - HOOK_END)
    if d < 0.22:
        setc(ctx, hexc("#FFFFFF", 0.9 * (1 - d / 0.22) ** 1.5))
        ctx.paint()


def draw_vignette(ctx):
    rg = cairo.RadialGradient(540, 1000, 500, 540, 1000, 1250)
    rg.add_color_stop_rgba(0, 0, 0, 0, 0)
    rg.add_color_stop_rgba(1, 0, 0, 0, 0.3)
    ctx.set_source(rg)
    ctx.paint()


# ---------------------------------------------------------------- escena completa
def draw_world(ctx, t, cam):
    s = wall_state(t)
    draw_sky(ctx, t, cam)
    ctx.save()
    cam.apply(ctx)
    draw_hills(ctx, t)
    bnd = soil_boundary(t, s)
    draw_soil(ctx, t, s, bnd)
    draw_bands(ctx, t, s, bnd)
    draw_bushes(ctx, t, s)
    draw_seep(ctx, t)
    draw_gravel(ctx, s)
    draw_water(ctx, t, s, bnd)
    draw_wall(ctx, t, s)
    draw_tubes(ctx, t, s)
    draw_highlight(ctx, t, s)
    draw_weight_block(ctx, t, s)
    draw_pressure(ctx, t, s)
    draw_slide_marks(ctx, t, s)
    draw_passive(ctx, t, s)
    draw_jets(ctx, t, s)
    draw_house(ctx, t)
    draw_front_bush(ctx, t)
    draw_rocks(ctx, t, s)
    draw_debris(ctx, t, s)
    ctx.restore()
    draw_light(ctx, t)
    draw_rain(ctx, t)
    draw_vignette(ctx)
