"""Une el video sin sonido con la mezcla de audio (normalizada a -15 LUFS) en el MP4 final."""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, "build")
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "muro_de_contencion.mp4")
LN = "loudnorm=I=-15:TP=-1.5:LRA=11"


def main():
    mix = os.path.join(BUILD, "mix.wav")
    res = subprocess.run(["ffmpeg", "-hide_banner", "-i", mix, "-af", LN + ":print_format=json", "-f", "null", "-"],
                         capture_output=True, text=True)
    m = json.loads(re.search(r"\{[^{}]*\}", res.stderr[res.stderr.rfind("[Parsed_loudnorm"):]).group(0))
    af = (f"{LN}:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:"
          f"measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true,aresample=48000")
    subprocess.check_call(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(BUILD, "video_silent.mp4"),
                           "-i", mix, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-af", af, "-c:a", "aac",
                           "-b:a", "192k", "-ar", "48000", "-shortest", "-movflags", "+faststart", OUT])
    print("listo:", OUT)


if __name__ == "__main__":
    main()
