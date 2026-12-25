# The propeller sounds, both out of the one recording ("Airship propeller engine" by freesound_community on Pixabay,
# CREDITS.md; our cut of it: originals/sounds/prop.mp3). As recorded nearly all of it is one hum at 62 Hz, which small
# speakers can't play: here its overtones (the buzz of the blades) are brought up so it reads as propellers on anything.
#   prop.mp3   four propellers a hair apart, beating against each other: the bombers; the tiltrotor (audio.js plays it lower)
#   rotor.mp3  the same slowed down and chopped by the blades (~11.6 a second): the helicopter
#   python3 -I tools/sound/prop.py
import subprocess, os
import numpy as np
from scipy import signal
SR = 44100; D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../'); OUT = D + 'public/sounds/'
x = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', D + 'originals/sounds/prop.mp3', '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout, np.float32).astype(float)
x = x[int(.1 * SR):-int(.1 * SR)]; x /= np.sqrt((x ** 2).mean())
bp = lambda y, a, b, n=2: signal.sosfiltfilt(signal.butter(n, [a, b], 'bandpass', fs=SR, output='sos'), y)
unit = lambda y: y / np.sqrt((y ** 2).mean())
def at(y, r, off=0): n = np.arange(int(len(y) / r) - 1) * r; return np.interp((n + off * SR) % (len(y) - 1), np.arange(len(y)), y)
def blades(y, sharp=5):   # each blade's thump sharpened (its overtones), and the recording's own rush of air
    h = bp(y, 45, 80); p = np.maximum(0, h / np.abs(h).max()) ** sharp
    return .5 * unit(bp(y, 40, 90)) + .8 * unit(bp(p, 110, 420)) + .55 * unit(bp(p, 400, 1500)) + .38 * unit(bp(y, 300, 5000)) * (.45 + 1.1 * np.sqrt(p))
def save(name, y, rms):
    y = signal.sosfiltfilt(signal.butter(2, 6500, fs=SR, output='sos'), y); y = np.tanh(unit(y) * .55); y = unit(y) * rms; y = y / max(1, np.abs(y).max() / .97)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '80k', OUT + name], input=y.astype(np.float32).tobytes())
    print(name, round(len(y) / SR, 1), 's', os.path.getsize(OUT + name), 'bytes, peak', np.abs(y).max().round(2))
one = blades(x); P = [at(one, r, o) for r, o in ((1, 0), (1.009, 2.1), (.992, 4.4), (1.017, 6.7))]; n = min(map(len, P)); save('prop.mp3', sum(w * p[:n] for w, p in zip((1, .8, .8, .6), P)), .36)
slow = at(blades(x, 7), .75); t = np.arange(len(slow)) / SR
ph = np.unwrap(np.angle(signal.hilbert(bp(slow, 38, 56)))) / 2 / np.pi / 4 % 1   # (every fourth beat: one blade going by)
chop = np.exp(-ph * 5.5) * np.minimum(1, ph / .05) * 1.9 + .22; save('rotor.mp3', slow * chop, .34)
