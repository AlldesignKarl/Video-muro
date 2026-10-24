#!/usr/bin/env bash
# Genera el video completo: voz -> animacion -> musica/efectos -> MP4 final.
set -euo pipefail
cd "$(dirname "$0")/.."

MODELS=build/models
mkdir -p "$MODELS"
REL=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
[ -f "$MODELS/kokoro-v1.0.onnx" ] || curl -sSL -o "$MODELS/kokoro-v1.0.onnx" "$REL/kokoro-v1.0.onnx"
[ -f "$MODELS/voices-v1.0.bin" ] || curl -sSL -o "$MODELS/voices-v1.0.bin" "$REL/voices-v1.0.bin"

python3 video/voice.py
python3 video/render.py video
python3 video/audio.py
python3 video/mux.py muro_de_contencion.mp4
