#!/bin/sh
# Konvertiert MP3- und M4A-Dateien in ein Alexa-kompatibles MP3-Format (CBR, 320kbps, 44kHz, Stereo)
# Originale bleiben in /media-source, konvertierte Dateien landen in /media-converted

SRC="/media-source"
DST="/media-converted"

mkdir -p "$DST"

echo "=== Audio-Konvertierung für Alexa ==="

for file in "$SRC"/*.mp3 "$SRC"/*.MP3 "$SRC"/*.m4a "$SRC"/*.M4A; do
  [ -f "$file" ] || continue

  srcname=$(basename "$file")
  # Zieldatei immer als .mp3 (auch wenn Quelle .m4a ist)
  outname="$(echo "$srcname" | sed 's/\.[^.]*$//').mp3"
  outfile="$DST/$outname"

  # Nur konvertieren, wenn Quelldatei neuer ist oder Ziel fehlt
  if [ "$outfile" -nt "$file" ] 2>/dev/null; then
    echo "Überspringe $srcname (bereits aktuell)"
    continue
  fi

  echo "Konvertiere: $srcname -> $outname"
  ffmpeg -y -i "$file" \
    -codec:a libmp3lame \
    -b:a 320k \
    -ar 44100 \
    -ac 2 \
    -map_metadata -1 \
    "$outfile" 2>/dev/null

  if [ $? -eq 0 ]; then
    echo "  OK: $outname"
  else
    echo "  FEHLER: $srcname"
  fi
done

echo "=== Konvertierung abgeschlossen: $(ls "$DST"/*.mp3 2>/dev/null | wc -l) Dateien ==="
