# Our turbine's steady whines (public/sounds/whinehi.mp3, whinelo.mp3), out of the start-up recordings (CREDITS.md:
# derrickmckinnon on Pixabay; the source files aren't in the repo):
# - high power: the long steady run after the spool-up ("Jet engine starting", 24.5-37.5 s)
# - idle: there is no steady low run, so a stretch of the spool-down ("Starting of jet engine", 64.5-79 s) with its fall
#   taken out: its main tone followed down, time stretched the other way, so every tone (all from the one shaft) holds
# both kept to their whistles: narrow bands round the steady tones, the rush of air between them nearly gone, no low
# roar, nothing of the piercing 9 kHz screech.   python3 -I tools/sound/whines.py <starting-of-jet-engine> <jet-engine-starting>
import subprocess, sys, os
import numpy as np
from scipy import signal
SR = 44100; OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/sounds/')
def load(f, a, b): return np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(a), '-t', str(b - a), '-i', f, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout, np.float32).astype(np.float64)
def spec(x, n=8192, h=1024): return signal.stft(x, SR, nperseg=n, noverlap=n - h, window='hann')
def tones(x, lo, hi, k=8):          # the steady tones: peaks of the average spectrum well over their surroundings
    f, _, Z = spec(x, 16384, 4096); P = 10 * np.log10((np.abs(Z) ** 2).mean(1) + 1e-14)
    m = signal.medfilt(P, 61); d = P - m; pk, _ = signal.find_peaks(d, height=4.5, distance=30); pk = [i for i in pk if lo < f[i] < hi]
    return sorted((f[i], d[i], P[i]) for i in sorted(pk, key=lambda i: -(d[i] + 0.4 * P[i]))[:k])
def whistles(x, T, lo, hi, air, wide):
    f, t, Z = spec(x); g = np.full(len(f), air)
    for fr, *_ in T: g = np.maximum(g, np.exp(-((f - fr) / wide) ** 2))
    g *= 1 / (1 + np.exp(-(f - lo) / 60)) / (1 + np.exp((f - hi) / 90))
    _, y = signal.istft(Z * g[:, None], SR, nperseg=8192, noverlap=8192 - 1024, window='hann'); return y[:len(x)]
def level(y, w=0.9):                # one loudness all along, its quick natural flutter kept
    n = int(SR * w); e = np.sqrt(signal.fftconvolve(np.pad(y ** 2, n, mode='reflect'), np.hanning(2 * n + 1) / np.hanning(2 * n + 1).sum(), 'same')[n:-n] + 1e-12)
    y = y / e; return y / np.sqrt((y ** 2).mean()) * 0.16
def save(y, name):
    p = subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '80k', OUT + name], input=y.astype(np.float32).tobytes()); print(name, round(len(y) / SR, 1), 's', os.path.getsize(OUT + name), 'peak', round(np.abs(y).max(), 2))
hi = load(sys.argv[2], 24.5, 37.5); T = tones(hi, 1900, 6300); print('high tones', [tuple(np.round(q, 1)) for q in T]); save(level(whistles(hi, T, 1800, 6300, 0.06, 45)), 'whinehi.mp3')
lo = load(sys.argv[1], 64.5, 76.5); f, t, Z = spec(lo, 8192, 512); A = np.abs(Z)
tr = []; F = 0; v = 0.0             # (the main tone followed down: the strongest line near where its fall should have it by now)
for i in range(len(t)):
    G = F * np.exp(v) if F else 0; m = np.flatnonzero((f > G * 0.975) & (f < G * 1.02)) if F else np.flatnonzero((f > 3000) & (f < 4600))
    j = m[np.argmax(A[m, i])]; a, b, c = np.log(A[j - 1:j + 2, i] + 1e-12); q = (j + 0.5 * (a - c) / (a - 2 * b + c)) * f[1]
    if F: n = G + 0.4 * (q - G); v = 0.93 * v + 0.07 * np.log(n / F); F = n
    else: F = q; v = -0.0016
    tr.append(F)
tr = np.array(tr); print('falls', tr[::86].round()); tr = np.exp(signal.savgol_filter(np.log(tr), 61, 3))
F0 = 2150.0; n = np.arange(len(lo)) / SR; u = np.cumsum(np.interp(n, t, tr)) / SR / F0; uu = np.arange(0, u[-1], 1 / SR); y = np.interp(np.interp(uu, u, n), n, lo)[int(SR * 0.4):-int(SR * 0.4)]
T = tones(y, 1500, 6300); print('low tones', [tuple(np.round(q, 1)) for q in T], round(len(y) / SR, 1)); save(level(whistles(y, T, 1500, 6000, 0.05, 45)), 'whinelo.mp3')
