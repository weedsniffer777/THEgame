# cut.sh L|P : the preview video, hard cuts, no sound. Run in a work folder holding fr/ (film.js, hang.js) and
# seg/L_flare L_kill L_ship, P_climb P_boom P_miss P_chase (.mp4: cut from the user's own screen recordings).
exec 9>cut.lock; flock 9; K=$1; [ $K = L ] && { S=1920:1080; C=/home/user/THEgame/store/cover_landscape_1920x1080.png; } || { S=1080:1620; C=/home/user/THEgame/store/cover_portrait_800x1200.png; }
E='-an -c:v libx264 -preset veryfast -crf 12 -r 60'
cine(){ ffmpeg -v error -y -framerate 60 -start_number $2 -i fr/$1_$K/%04d.jpg -frames:v $3 -vf "scale=$S:in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,setsar=1,format=yuv420p" $E seg/${K}_c_$1.mp4; }
cine cobra 22 134; cine canyon 14 92; cine bombs 64 108; cine flyby 42 108; cine raptor 24 104; cine hang 0 144
if [ $K = L ]; then O="c_flyby c_raptor flare c_canyon kill c_hang c_cobra c_bombs ship"; else O="c_flyby c_raptor climb c_canyon boom c_hang c_cobra miss chase c_bombs"; fi
I=""; F=""; n=0; for s in $O; do I="$I -i seg/${K}_$s.mp4"; F="$F[$n:v]"; n=$((n+1)); done
ffmpeg -v error -y $I -filter_complex "${F}concat=n=$n:v=1,trim=end_frame=1194,setpts=PTS-STARTPTS[v]" -map "[v]" -an -r 60 -c:v libx264 -profile:v high -preset slow -crf 17 -maxrate 18M -bufsize 18M -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709 -movflags +faststart tmp_$K.mp4 && mv tmp_$K.mp4 out_$K.mp4
ffprobe -v error -count_frames -show_entries stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames:format=duration,size -of csv out_$K.mp4
