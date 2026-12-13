# Filmoteca launch sound A ("gong cald"), cleaner version (2026-11-29: the first one buzzed when it started on a phone).
# What changed against make-sounds.py: smooth (sine-shaped) swell instead of a straight ramp; the chord an octave up (C3–E4) and a
# low cut at 110 Hz (small speakers rattle and buzz on 65–100 Hz); a soft reverb tail made from decaying noise instead of six short
# echoes (those made a metallic comb buzz); stereo with a different tail per side; peak at -3 dB, about -18 LUFS.
# Run: python3 -I make-sound-a-hq.py <outDir>  → A-gong-cald-v2.wav (ffmpeg makes the .m4a)
import sys, wave, numpy as np
SR = 48000; out = sys.argv[1] if len(sys.argv) > 1 else '.'; rng = np.random.default_rng(11)
L = 3.2; N = int(SR * L); x = np.arange(N) / SR
def env(start, att, dec):
    t = x - start; e = np.where(t < 0, 0, np.where(t < att, np.sin(np.pi / 2 * np.clip(t / att, 0, 1)) ** 2, np.exp(-(t - att) / dec)))
    return e
def note(f, start, att, dec, harm, det=0.0006):
    # three very slightly detuned voices (2026-11-29: a wider detune warbled after 1 s), and the
    # overtones die out much sooner than the note itself, as on a struck gong: what stays is round, not buzzy
    s = np.zeros(N); t = np.clip(x - start, 0, None)
    for h, g in harm:
        fade = 1.0 if h == 1 else np.exp(-t / .35)
        for d in (1 - det, 1, 1 + det): s += g * fade * np.sin(2 * np.pi * f * h * d * x + rng.uniform(0, 6.28))
    return s * env(start, att, dec) / 3
warm = ((1, 1), (2, .32), (3, .1), (4, .035))
dry = np.zeros(N)
for f, g in ((130.81, 1.0), (196.0, .8), (261.63, .6), (329.63, .3)):   # C3 G3 C4 E4: phone and TV speakers both play these cleanly
    dry += g * note(f, 0, .55, 1.0, warm)
dry += .22 * note(392.0, .45, .03, .7, ((1, 1), (2.0, .15)))   # the soft bell of A, rounder (no 2.76 partial)
def lowcut(s, fc):   # one-pole high-pass, run twice
    a = np.exp(-2 * np.pi * fc / SR)
    for _ in range(2):
        y = np.zeros_like(s); p = 0.0; q = 0.0
        y = np.empty_like(s)
        for i in range(len(s)): q = a * (q + s[i] - p); p = s[i]; y[i] = q
        s = y
    return s
def tail(seed):
    r = np.random.default_rng(seed); n = int(SR * 2.2); t = np.arange(n) / SR
    ir = r.standard_normal(n) * np.exp(-t / .55); k = np.ones(24) / 24; ir = np.convolve(ir, k, 'same')
    ir[:int(SR * .012)] = 0; return ir / np.sqrt(np.sum(ir ** 2))
def conv(a, b):
    m = len(a) + len(b); F = 1 << (m - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(a, F) * np.fft.rfft(b, F), F)[:len(a)]
dry = lowcut(dry, 110)
left = dry + .35 * conv(dry, tail(1)); right = dry + .35 * conv(dry, tail(2))
st = np.stack([left, right], 1)
fade = int(SR * .35); st[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 2
st = st / np.max(np.abs(st)) * 10 ** (-3 / 20)
with wave.open(f'{out}/A-gong-cald-v2.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st * 32767).astype('<i2').tobytes())
