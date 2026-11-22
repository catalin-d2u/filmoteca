"""Generates the original Filmoteca icons (amber dot + film strip on dark) for webOS and iOS.
   python3 tools/make-icons.py webos/app/img
   python3 tools/make-icons.py ios/App/Resources/Assets.xcassets/AppIcon.appiconset ios
"""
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
if len(sys.argv) > 2 and sys.argv[2] == 'ios':
    # iOS single-size app icon (Xcode 14+): opaque 1024x1024, no alpha
    icon(1024, sys.argv[1] + '/AppIcon-1024.png'); Image.open(sys.argv[1] + '/AppIcon-1024.png').convert('RGB').save(sys.argv[1] + '/AppIcon-1024.png')
else:
    icon(80, sys.argv[1] + '/icon.png'); icon(130, sys.argv[1] + '/largeIcon.png')
