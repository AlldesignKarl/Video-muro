# Muro de contención explicado en 1 minuto

Video vertical (1080×1920, 30 fps, 76 s) estilo Instagram/Reels que explica cómo funciona un
muro de contención: empuje del terreno, vuelco, zapata (puntera y talón), contrapeso,
pantalla y acero de refuerzo, deslizamiento y dentellón, presión del agua y lloraderos
(barbacanas) con grava de drenaje.

**Video final:** [`muro_de_contencion.mp4`](muro_de_contencion.mp4)

## Cómo se genera

Todo se hace por código, sin recursos externos aparte del modelo de voz:

| Archivo | Qué hace |
| --- | --- |
| `video/script_lines.py` | Guion de la voz en off |
| `video/voice.py` | Voz en español latino (Kokoro TTS) y tiempos por palabra |
| `video/cues.py` | Momentos clave de la animación sincronizados con la voz |
| `video/scene.py` | Escena a escala real (1 m ≈ 100 px): terreno, muro, casa, sombras, lluvia |
| `video/render.py` | Tarjetas, etiquetas, subtítulos y codificación del video |
| `video/audio.py` | Música, efectos de sonido y mezcla con la voz |
| `video/mux.py` | Une imagen y audio (normalizado a -15 LUFS) |

```bash
pip install -r requirements.txt
./video/make.sh      # descarga el modelo de voz si falta y genera muro_de_contencion.mp4
```
