"""Renderiza el video animado del muro de contencion (1080x1920, 30 fps) con pycairo.

La escena (terreno, muro, casa, efectos) esta en scene.py; aqui va la interfaz
(tarjetas, etiquetas, insignias, subtitulos) y la salida de video.

Uso:
  python3 video/render.py preview 3.0 12.5 ...   -> PNGs en build/preview/
  python3 video/render.py video                  -> build/video_silent.mp4
"""
import math
import os
import subprocess
import sys
from multiprocessing import Pool

import cairo
import uharfbuzz as hb

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cues import DUR, LINES  # noqa: E402
from scene import (BUILD, C, FPS, H, T, W, Cam, alpha, clamp, draw_flash,  # noqa: E402
                   draw_rewind, draw_world, eback, eio, eout, hexc, le, lerp, ls, poly, prog, rrect, setc,
                   smooth)

# ---------------------------------------------------------------- tipografia
FONT_DIR = "/usr/share/fonts/opentype/inter/"


class Font:
    def __init__(self, file, family):
        face = hb.Face(hb.Blob.from_file_path(FONT_DIR + file))
        self.upem = face.upem
        self.hbf = hb.Font(face)
        self.cface = cairo.ToyFontFace(family, cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_NORMAL)
        self.cache = {}

    def shape(self, s):
        r = self.cache.get(s)
        if r is None:
            buf = hb.Buffer()
            buf.add_str(s)
            buf.guess_segment_properties()
            hb.shape(self.hbf, buf, {"kern": True, "liga": True})
            g, x = [], 0
            for i, p in zip(buf.glyph_infos, buf.glyph_positions):
                g.append((i.codepoint, (x + p.x_offset) / self.upem, -p.y_offset / self.upem))
                x += p.x_advance
            r = (g, x / self.upem)
            self.cache[s] = r
        return r

    def width(self, s, size):
        return self.shape(s)[1] * size

    def path(self, ctx, s, x, y, size):
        g, _ = self.shape(s)
        ctx.set_font_face(self.cface)
        ctx.set_font_size(size)
        ctx.glyph_path([cairo.Glyph(gid, x + gx * size, y + gy * size) for gid, gx, gy in g])


F_BLACK = Font("InterDisplay-Black.otf", "Inter Display Black")
F_XBOLD = Font("InterDisplay-ExtraBold.otf", "Inter Display ExtraBold")
F_BOLD = Font("Inter-Bold.otf", "Inter")
F_SEMI = Font("Inter-SemiBold.otf", "Inter SemiBold")
F_MED = Font("Inter-Medium.otf", "Inter Medium")
CAP = 0.727


def draw_text(ctx, font, s, x, y, size, color, align="c", stroke=None, sw=0, shadow=None):
    """Texto con (x, y) = centro horizontal / alto de mayusculas centrado verticalmente."""
    w = font.width(s, size)
    x0 = x - w / 2 if align == "c" else (x if align == "l" else x - w)
    y0 = y + CAP * size / 2
    if shadow:
        ctx.save()
        ctx.translate(shadow[0], shadow[1])
        font.path(ctx, s, x0, y0, size)
        if stroke:
            ctx.set_line_width(sw * 2)
            ctx.set_line_join(cairo.LINE_JOIN_ROUND)
            setc(ctx, shadow[2])
            ctx.stroke_preserve()
        setc(ctx, shadow[2])
        ctx.fill()
        ctx.restore()
    if stroke:
        font.path(ctx, s, x0, y0, size)
        ctx.set_line_width(sw * 2)
        ctx.set_line_join(cairo.LINE_JOIN_ROUND)
        setc(ctx, stroke)
        ctx.stroke()
    font.path(ctx, s, x0, y0, size)
    setc(ctx, color)
    ctx.fill()
    return w


def wrap(font, s, size, maxw):
    words, lines, cur = s.split(), [], ""
    for w in words:
        test = (cur + " " + w).strip()
        if font.width(test, size) <= maxw or not cur:
            cur = test
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


# ---------------------------------------------------------------- etiquetas (espacio de pantalla)
LABELS = [
    # texto, estilo, t_in, t_out, ancla (mundo), desplazamiento en pantalla
    ("Casa", "light", T["house"] + 0.3, T["build"] - 0.3, (150, 900), (0, -150)),
    ("Talud de tierra", "light", T["talud"] + 0.45, T["build"] - 0.3, (800, 940), (-20, -235)),
    ("Muro", "light", T["build"] + 0.6, T["press1"] + 0.3, (530, 830), (-190, -40)),
    ("Empuje del terreno", "red", T["empuje_lbl"] - 0.1, T["crack1"] + 0.1, (700, 1060), (130, -280)),
    ("Zapata", "light", T["zapata_lbl"], T["puntera"] - 0.05, (650, 1250), (110, 140)),
    ("Puntera", "light", T["puntera"], T["peso"] + 0.4, (460, 1252), (-150, 120)),
    ("Talón", "light", T["talon"], T["peso"] + 0.4, (700, 1252), (130, 120)),
    ("Peso de la tierra", "blue", T["pesa"] + 0.2, le("peso") + 0.3, (700, 1180), (40, 190)),
    ("Pantalla", "light", T["pantalla"], T["agrieta"] - 0.1, (530, 900), (-215, -60)),
    ("Grietas", "red", T["agrieta"] + 0.15, T["varillas"] + 0.4, (552, 1170), (170, 120)),
    ("Varillas de acero", "light", T["varillas"] + 0.3, le("acero") + 0.3, (514, 960), (-240, -80)),
    ("Deslizamiento", "red", T["deslizar"] + 0.4, T["rewind2"], (470, 1300), (-140, 90)),
    ("Dentellón", "light", T["dentellon"] + 0.35, le("dentellon") + 0.5, (585, 1310), (230, 50)),
    ("Agua acumulada", "blue", T["acumula"] + 1.0, T["grava"] - 0.2, (880, 1160), (-45, -259)),
    ("Grava de drenaje", "light", T["grava"] + 0.3, le("lloraderos") + 0.4, (590, 860), (210, -150)),
    ("Lloraderos", "blue", T["lloraderos_lbl"], le("lloraderos") + 0.4, (500, 975), (-220, -110)),
    # resumen
    ("Zapata", "light", T["r_zapata"], DUR + 1, (650, 1250), (130, 150)),
    ("Talón", "light", T["r_talon"], DUR + 1, (730, 1240), (150, 40)),
    ("Acero", "light", T["r_acero"], DUR + 1, (546, 1060), (240, -40)),
    ("Dentellón", "light", T["r_dentellon"], DUR + 1, (557, 1320), (-200, 75)),
    ("Lloraderos", "blue", T["r_lloraderos"], DUR + 1, (500, 975), (-215, -40)),
    ("Pantalla", "light", T["final"], DUR + 1, (510, 830), (-200, -70)),
    ("Grava", "light", T["final"] + 0.15, DUR + 1, (590, 880), (230, -110)),
    ("Puntera", "light", T["final"] + 0.3, DUR + 1, (440, 1255), (-175, -8)),
]

STYLE = {
    "light": (hexc("#FFFFFF"), C["ink"], hexc("#FFFFFF")),
    "red": (C["red"], hexc("#FFFFFF"), C["red"]),
    "blue": (C["blue"], hexc("#FFFFFF"), C["blue"]),
    "green": (C["green"], hexc("#FFFFFF"), C["green"]),
}


def draw_label(ctx, t, cam, text, style, t_in, t_out, anchor, off):
    if t < t_in or t > t_out:
        return
    a_out = 1 - smooth(prog(t, t_out - 0.25, 0.25))
    p = prog(t, t_in, 0.45)
    bg, fg, line = STYLE[style]
    ax, ay = cam.w2s(*anchor)
    lx, ly = ax + off[0], ay + off[1]
    size = 38
    tw = F_BOLD.width(text, size)
    bw, bh = tw + 44, 66
    lx = clamp(lx, 40 + bw / 2, 1010 - bw / 2)
    # linea guia
    lp = eout(p / 0.5)
    ex, ey = lerp(ax, lx, lp), lerp(ay, ly, lp)
    ctx.set_line_width(4)
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    setc(ctx, hexc("#0E1A2B", 0.5 * a_out))
    ctx.move_to(ax + 1.5, ay + 2)
    ctx.line_to(ex + 1.5, ey + 2)
    ctx.stroke()
    setc(ctx, alpha(line, a_out))
    ctx.move_to(ax, ay)
    ctx.line_to(ex, ey)
    ctx.stroke()
    setc(ctx, hexc("#0E1A2B", a_out))
    ctx.arc(ax, ay, 9, 0, 2 * math.pi)
    ctx.fill()
    setc(ctx, alpha(line if style != "light" else C["yellow"], a_out))
    ctx.arc(ax, ay, 5.5, 0, 2 * math.pi)
    ctx.fill()
    # caja
    g = eback(clamp((p - 0.25) / 0.75))
    if g <= 0.01:
        return
    ctx.save()
    ctx.translate(lx, ly)
    ctx.scale(g, g)
    rrect(ctx, -bw / 2 + 3, -bh / 2 + 6, bw, bh, bh / 2)
    setc(ctx, hexc("#0E1A2B", 0.35 * a_out))
    ctx.fill()
    rrect(ctx, -bw / 2, -bh / 2, bw, bh, bh / 2)
    setc(ctx, alpha(bg, a_out))
    ctx.fill()
    draw_text(ctx, F_BOLD, text, 0, 0, size, alpha(fg, a_out))
    ctx.restore()


def draw_labels(ctx, t, cam):
    for lab in LABELS:
        draw_label(ctx, t, cam, *lab)


# ---------------------------------------------------------------- insignias (falla / solucion)
BADGES = [
    ("¡SE VUELCA!", "red", T["tip"] + 0.35, T["rewind1"] - 0.05, (705, 905)),
    ("NO SE VUELCA", "green", T["evita"] + 0.1, le("peso") + 0.45, (730, 1415)),
    ("SE AGRIETA", "red", T["agrieta"] + 0.3, T["varillas"] + 0.2, (300, 1415)),
    ("RESISTE", "green", T["acero_ok"], T["desliza"] + 0.1, (300, 1415)),
    ("SE DESLIZA", "red", T["deslizar"] + 0.7, T["rewind2"], (760, 1415)),
    ("NO SE DESLIZA", "green", T["clava"] + 0.6, le("dentellon") + 0.6, (330, 1430)),
    ("PRESIÓN ×2", "red", T["presion"] + 0.25, T["grava"] - 0.1, (760, 1415)),
    ("PRESIÓN ALIVIADA", "green", T["alivian"] + 0.2, le("lloraderos") + 0.6, (690, 1415)),
]


def draw_badge(ctx, t, text, style, t_in, t_out, pos):
    if t < t_in or t > t_out:
        return
    a = 1 - smooth(prog(t, t_out - 0.2, 0.2))
    g = eback(prog(t, t_in, 0.4), 2.2)
    if g <= 0.01:
        return
    wob = math.sin(prog(t, t_in, 0.6) * math.pi * 3) * 0.06 * (1 - prog(t, t_in, 0.6))
    bg = C["red"] if style == "red" else C["green"]
    size = 44
    tw = F_BLACK.width(text, size)
    bw, bh = tw + 112, 86
    x, y = pos
    x = clamp(x, 40 + bw / 2, 1040 - bw / 2)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(-0.04 + wob)
    ctx.scale(g, g)
    rrect(ctx, -bw / 2 + 4, -bh / 2 + 8, bw, bh, 22)
    setc(ctx, hexc("#000000", 0.3 * a))
    ctx.fill()
    rrect(ctx, -bw / 2, -bh / 2, bw, bh, 22)
    setc(ctx, alpha(bg, a))
    ctx.fill_preserve()
    ctx.set_line_width(5)
    setc(ctx, hexc("#FFFFFF", a))
    ctx.stroke()
    # icono
    ix = -bw / 2 + 46
    setc(ctx, hexc("#FFFFFF", a))
    ctx.arc(ix, 0, 25, 0, 2 * math.pi)
    ctx.fill()
    setc(ctx, alpha(bg, a))
    ctx.set_line_width(7)
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    if style == "red":
        ctx.move_to(ix - 10, -10)
        ctx.line_to(ix + 10, 10)
        ctx.move_to(ix + 10, -10)
        ctx.line_to(ix - 10, 10)
    else:
        ctx.move_to(ix - 12, 1)
        ctx.line_to(ix - 3, 10)
        ctx.line_to(ix + 13, -9)
    ctx.stroke()
    draw_text(ctx, F_BLACK, text, ix + 33, 0, size, hexc("#FFFFFF", a), align="l")
    ctx.restore()


def draw_badges(ctx, t):
    for b in BADGES:
        draw_badge(ctx, t, *b)


# ---------------------------------------------------------------- tarjeta superior
CARDS = [
    (0.0, "hook", None, None, None),
    (ls("casa") - 0.35, "EL PROBLEMA", "blue", "TALUD DE TIERRA", "Un desnivel de tierra junto a tu casa tiende a caerse hacia abajo."),
    (T["build"], "LA IDEA", "blue", "MURO DE CONTENCIÓN", "Una pared que sostiene la tierra en su lugar."),
    (ls("empuje") - 0.2, "LA FUERZA", "amber", "EMPUJE DEL TERRENO", "La tierra empuja de lado, y más fuerte cuanto más profundo."),
    (ls("vuelco") - 0.15, "FALLA 1", "red", "VUELCO", "Sin una base, el empuje rompe el muro y lo tumba."),
    (ls("zapata") - 0.25, "SOLUCIÓN 1", "green", "ZAPATA", "La base del muro: la puntera va adelante y el talón va atrás."),
    (ls("peso") - 0.15, "SOLUCIÓN 1", "green", "CONTRAPESO", "La tierra sobre el talón empuja hacia abajo y sujeta el muro."),
    (ls("grieta") - 0.15, "FALLA 2", "red", "PANTALLA AGRIETADA", "La pantalla es la parte vertical: el empuje la dobla y la agrieta."),
    (ls("acero") - 0.15, "SOLUCIÓN 2", "green", "ACERO DE REFUERZO", "Varillas dentro del concreto que aguantan la tensión."),
    (ls("desliza") - 0.15, "FALLA 3", "red", "DESLIZAMIENTO", "El empuje arrastra todo el muro hacia la casa."),
    (ls("dentellon") - 0.15, "SOLUCIÓN 3", "green", "DENTELLÓN", "Una llave bajo la zapata que se clava en el suelo y frena el muro."),
    (ls("lluvia") - 0.15, "FALLA 4", "red", "PRESIÓN DEL AGUA", "La tierra mojada empuja casi el doble."),
    (ls("lloraderos") - 0.15, "SOLUCIÓN 4", "green", "LLORADEROS", "Tubos que dejan salir el agua. La grava la filtra y la guía."),
    (ls("resumen") - 0.15, "RESUMEN", "yellow", "ASÍ AGUANTA", "Zapata · Talón · Acero · Dentellón · Lloraderos"),
    (ls("cta") - 0.1, "TIP", "yellow", "GUÁRDALO", "Para tu próxima obra."),
]
PILL_COL = {"blue": C["blue"], "amber": hexc("#F39C12"), "red": C["red"], "green": C["green"], "yellow": C["yellow"]}


def draw_hook(ctx, t, a, slide):
    ctx.save()
    ctx.translate(0, slide)
    # tarjeta grande
    rrect(ctx, 60, 215, 960, 400, 40)
    setc(ctx, hexc("#0E1A2B", 0.88 * a))
    ctx.fill()
    p1 = max(1e-3, eback(prog(t, 0.15, 0.4)))
    ctx.save()
    ctx.translate(540, 285)
    ctx.scale(p1, p1)
    pill = "EXPLICADO EN 1 MINUTO"
    pw = F_XBOLD.width(pill, 30) + 48
    rrect(ctx, -pw / 2, -26, pw, 52, 26)
    setc(ctx, alpha(C["yellow"], a))
    ctx.fill()
    draw_text(ctx, F_XBOLD, pill, 0, 0, 30, alpha(C["navy"], a))
    ctx.restore()
    rows = [("¿Por qué un", 64, C["white"], 0.35, 370), ("MURO DE CONTENCIÓN", 86, C["yellow"], 0.55, 458),
            ("no se cae?", 64, C["white"], 0.85, 550)]
    for s_, size, col, t0, y in rows:
        k = eback(prog(t, t0, 0.45))
        if k <= 0:
            continue
        ctx.save()
        ctx.translate(540, y + (1 - k) * 30)
        f = F_BLACK
        while f.width(s_, size) > 900:
            size -= 2
        draw_text(ctx, f, s_, 0, 0, size, alpha(col, a * clamp(k)))
        ctx.restore()
    ctx.restore()


def draw_card(ctx, t):
    idx = 0
    for i, c in enumerate(CARDS):
        if t >= c[0]:
            idx = i
    t0, pill, pc, title, desc = CARDS[idx]
    p = prog(t, t0, 0.42) if idx > 0 else 1.0
    # tarjeta saliente
    if idx > 0 and p < 1:
        prev = CARDS[idx - 1]
        q = eio(p)
        if prev[1] == "hook":
            draw_hook(ctx, t, 1 - q, -40 * q)
        else:
            draw_card_body(ctx, prev[1], prev[2], prev[3], prev[4], 1 - q, -50 * q, 1.0)
    if pill == "hook":
        draw_hook(ctx, t, 1.0, 0)
        return
    k = eout(p)
    draw_card_body(ctx, pill, pc, title, desc, clamp(p * 1.6), 60 * (1 - k), 0.94 + 0.06 * eback(p))


def draw_card_body(ctx, pill, pc, title, desc, a, dy, sc):
    if a <= 0.01:
        return
    tsize = 82
    while F_BLACK.width(title, tsize) > 880:
        tsize -= 2
    lines = wrap(F_MED, desc, 38, 860)
    h = 40 + 52 + 26 + tsize * 0.9 + 26 + len(lines) * 50 + 30
    ctx.save()
    ctx.translate(540, 215 + dy)
    ctx.scale(sc, sc)
    ctx.translate(-540, 0)
    rrect(ctx, 64, 8, 960, h, 40)
    setc(ctx, hexc("#000000", 0.22 * a))
    ctx.fill()
    rrect(ctx, 60, 0, 960, h, 40)
    setc(ctx, hexc("#0E1A2B", 0.88 * a))
    ctx.fill()
    # pastilla
    pw = F_XBOLD.width(pill, 30) + 48
    rrect(ctx, 100, 40, pw, 52, 26)
    setc(ctx, alpha(PILL_COL[pc], a))
    ctx.fill()
    draw_text(ctx, F_XBOLD, pill, 100 + pw / 2, 66, 30, alpha(C["navy"] if pc == "yellow" else C["white"], a))
    # titulo
    ty = 40 + 52 + 26 + tsize * 0.45
    draw_text(ctx, F_BLACK, title, 100, ty, tsize, alpha(C["white"], a), align="l")
    yy = ty + tsize * 0.45 + 26 + 22
    for ln in lines:
        draw_text(ctx, F_MED, ln, 100, yy, 38, alpha(hexc("#C8D6EA"), a), align="l")
        yy += 50
    ctx.restore()


# ---------------------------------------------------------------- subtitulos
def build_chunks():
    chunks = []
    for lid, l in LINES.items():
        cur = []
        for w in l["words"]:
            txt = " ".join(x["w"] for x in cur + [w])
            if cur and (len(cur) >= 4 or len(txt) > 24 or cur[-1]["w"][-1] in ",.:;?"):
                chunks.append(cur)
                cur = []
            cur.append(w)
        if cur:
            chunks.append(cur)
        chunks[-1][-1]["line_end"] = l["end"]
    out = []
    for i, c in enumerate(chunks):
        start = c[0]["t0"] - 0.06
        end = c[-1].get("line_end", None)
        nxt = chunks[i + 1][0]["t0"] - 0.06 if i + 1 < len(chunks) else DUR
        if end is not None:
            end = min(end + 0.35, nxt)
        else:
            end = nxt
        # solo se desvanece si despues viene una pausa (no entre fragmentos seguidos)
        out.append((start, end, c, nxt - end > 0.05 or i + 1 == len(chunks)))
    return out


CHUNKS = build_chunks()


def clean_word(w):
    return w.replace("¿", "¿").strip()


def draw_subs(ctx, t):
    for start, end, words, fade in CHUNKS:
        if start <= t < end:
            break
    else:
        return
    p = prog(t, start, 0.14)
    a = 1 - smooth(prog(t, end - 0.1, 0.1)) if fade else 1.0
    size = 64
    font = F_XBOLD
    texts = [clean_word(w["w"]) for w in words]
    space = 0.36 * size
    widths = [font.width(s, size) for s in texts]
    total = sum(widths) + space * (len(texts) - 1)
    while total > 900:
        size -= 2
        space = 0.36 * size
        widths = [font.width(s, size) for s in texts]
        total = sum(widths) + space * (len(texts) - 1)
    cx, cy = 530, 1532
    sc = 0.9 + 0.1 * eback(p)
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(sc, sc)
    x = -total / 2
    for s_, w_, wd in zip(texts, widths, words):
        active = wd["t0"] - 0.03 <= t < wd["t1"] + 0.05
        past = t >= wd["t0"]
        col = C["yellow"] if active else (C["white"] if past else hexc("#FFFFFF", 0.92))
        ctx.save()
        if active:
            ctx.translate(x + w_ / 2, 0)
            ctx.scale(1.08, 1.08)
            ctx.translate(-(x + w_ / 2), 0)
        draw_text(ctx, font, s_, x, 0, size, alpha(col, a), align="l", stroke=hexc("#0B1220", a), sw=8,
                  shadow=(0, 6, hexc("#000000", 0.45 * a)))
        ctx.restore()
        x += w_ + space
    ctx.restore()


def draw_cta_icon(ctx, t):
    if t < T["cta"]:
        return
    g = eback(prog(t, T["cta"] + 0.1, 0.45), 2.0)
    if g <= 0.01:
        return
    bob = math.sin((t - T["cta"]) * 6) * 5
    x, y = 905, 330 + bob
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(g, g)
    setc(ctx, C["yellow"])
    poly(ctx, [(-30, -42), (30, -42), (30, 42), (0, 20), (-30, 42)])
    ctx.fill()
    ctx.restore()


# ---------------------------------------------------------------- cuadro completo
def render(t):
    surf = cairo.ImageSurface(cairo.FORMAT_ARGB32, W, H)
    ctx = cairo.Context(surf)
    cam = Cam(t)
    draw_world(ctx, t, cam)
    draw_labels(ctx, t, cam)
    draw_badges(ctx, t)
    draw_rewind(ctx, t)
    draw_card(ctx, t)
    draw_cta_icon(ctx, t)
    draw_subs(ctx, t)
    draw_flash(ctx, t)
    return surf


# ---------------------------------------------------------------- salida
def render_bytes(i):
    surf = render(i / FPS)
    surf.flush()
    return bytes(surf.get_data())


def encode_segment(args):
    seg, a, b = args
    out = os.path.join(BUILD, f"seg_{seg:02d}.mp4")
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", f"{W}x{H}",
           "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
           "-profile:v", "high", "-threads", "2", out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for i in range(a, b):
        p.stdin.write(render_bytes(i))
    p.stdin.close()
    p.wait()
    return out


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "video"
    if mode == "preview":
        os.makedirs(os.path.join(BUILD, "preview"), exist_ok=True)
        for ts in sys.argv[2:]:
            surf = render(float(ts))
            surf.write_to_png(os.path.join(BUILD, "preview", f"f_{float(ts):06.2f}.png"))
        return
    n = int(math.ceil(DUR * FPS))
    nseg = 8
    bounds = [round(n * k / nseg) for k in range(nseg + 1)]
    jobs = [(k, bounds[k], bounds[k + 1]) for k in range(nseg)]
    with Pool(4) as pool:
        segs = pool.map(encode_segment, jobs)
    lst = os.path.join(BUILD, "segments.txt")
    with open(lst, "w") as f:
        for sgm in segs:
            f.write(f"file '{sgm}'\n")
    subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
                           "-c", "copy", os.path.join(BUILD, "video_silent.mp4")])
    for sgm in segs:
        os.remove(sgm)
    print("frames", n)


if __name__ == "__main__":
    main()
