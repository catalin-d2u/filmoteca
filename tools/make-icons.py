"""Generates the original Filmoteca icons (amber dot + film strip on dark) for webOS."""
import sys
from PIL import Image, ImageDraw
def icon(size, path):
    im = Image.new('RGBA', (size, size), (11, 13, 18, 255)); d = ImageDraw.Draw(im)
    s = size / 80
    d.rounded_rectangle([10*s, 22*s, 70*s, 58*s], radius=6*s, fill=(27, 32, 48, 255))
    for i in range(6):
        x = 14*s + i*10*s
        d.rectangle([x, 25*s, x+4*s, 28*s], fill=(11, 13, 18, 255)); d.rectangle([x, 52*s, x+4*s, 55*s], fill=(11, 13, 18, 255))
    d.ellipse([28*s, 28*s, 52*s, 52*s], fill=(245, 181, 68, 255))
    d.polygon([(37*s, 34*s), (37*s, 46*s), (47*s, 40*s)], fill=(26, 18, 0, 255))
    im.save(path)
icon(80, sys.argv[1] + '/icon.png'); icon(130, sys.argv[1] + '/largeIcon.png')
