# HOW TO PLAY's clips, each its own file, from howto_rec.js's frames: howto_clips.sh <the how folder> [crf]
O=$(cd "$(dirname "$0")/../.." && pwd)/public/ui/how; cd "$1"; mkdir -p $O
mk() { o=$1; y=$2; shift 2; for c in "$@"; do for f in $c/*.jpg; do echo "file '$PWD/$f'"; echo "duration 0.0416667"; done; done > $o.txt
  ffmpeg -v error -y -f concat -safe 0 -i $o.txt -vf "crop=$y,scale=432:230:flags=lanczos,format=yuv420p" -r 24 -c:v libx264 -profile:v main -preset veryslow -crf $CRF -movflags +faststart -an $O/$o.mp4; }
CRF=${2:-30}; mk mouse 640:340:0:40 aim & mk keys 640:340:0:40 pitch roll yaw & mk throttle 640:340:0:50 throttle & wait; mk fire 640:340:0:40 fire & mk airbrake 320:170:160:90 brake & mk flare 640:340:0:60 flare & wait
ls -la $O | awk '{print $5,$9}'; du -cb $O/*.mp4 | tail -1; for f in $O/*.mp4; do ffprobe -v error -show_entries format=duration -of csv=p=0 $f; done | tr '\n' ' '
