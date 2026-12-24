# Our turbine's constant squeal (public/sounds/squeal.mp3): the very high whistle the spool-up ends on, held. Out of the
# start-up recording's long steady run ("Jet engine starting" by derrickmckinnon on Pixabay, CREDITS.md; the source isn't
# in the repo): only the ~9 kHz line with its natural flutter, its slow drift taken out, nothing of the tones or the
# rush of air under it. Also prints where the same line is in the two spool sounds (audio.js UP / DOWN).
#   python3 -I tools/sound/squeal.py <jet-engine-starting>
import subprocess, sys, os
import numpy as np
from scipy import signal
SR = 44100; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/sounds/'); F0 = 9000.0
def load(f, a=0, b=999): return np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(a), '-t', str(b - a), '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout, np.float32).astype(np.float64)
x = load(sys.argv[1], 34.5, 47.5)
f, t, Z = signal.stft(x, SR, nperseg=16384, noverlap=16384 - 2048); m = (f > 8850) & (f < 9200); P = np.abs(Z[m]) ** 2
c = signal.savgol_filter((f[m][:, None] * P).sum(0) / P.sum(0), 41, 2)                 # (its slow drift)
n = np.arange(len(x)) / SR; u = np.cumsum(np.interp(n, t, c)) / SR / F0; y = np.interp(np.arange(0, u[-1], 1 / SR), u, x)
y = signal.sosfiltfilt(signal.butter(4, [F0 - 170, F0 + 170], 'bandpass', fs=SR, output='sos'), y)[int(SR * 0.4):-int(SR * 0.4)]
k = np.hanning(SR); e = np.sqrt(signal.fftconvolve(np.pad(y ** 2, SR, mode='reflect'), k / k.sum(), 'same')[SR:-SR]); y = y / e * 0.16
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '64k', OUT + 'squeal.mp3'], input=y.astype(np.float32).tobytes())
print('squeal.mp3', round(len(y) / SR, 1), 's', os.path.getsize(OUT + 'squeal.mp3'), 'bytes, rms', np.sqrt((y ** 2).mean()).round(3), 'peak', np.abs(y).max().round(2))
# the line in the spool sounds, laid by hand through a few points and drawn onto the strongest line near them
for name, pts in (('spoolup', [(0.7, 2700), (1.5, 3219), (3, 3830), (4, 4270), (4.75, 4640), (5.5, 5050), (6.25, 5600), (7, 6480), (7.8, 7900)]),
                  ('spooldown', [(0.2, 9030), (1, 9033), (1.5, 8032), (2, 7118), (3, 5934), (4, 5126), (5, 4507), (6, 4015), (7, 3605), (8, 3264), (9, 2970)])):
    q = load(OUT + name + '.mp3'); f, t, Z = signal.stft(q, SR, nperseg=4096, noverlap=3072); A = np.abs(Z); r = []
    for s in np.arange(0.75, 8 if name == 'spoolup' else 9, 0.5):
        g = np.interp(s, *zip(*pts)); m = np.flatnonzero((f > g * 0.96) & (f < g * 1.04)); i = np.argmin(abs(t - s)); r.append((round(float(s), 2), int(f[m[np.argmax(A[m, i - 3:i + 4].mean(1))]])))
    print(name, r)
