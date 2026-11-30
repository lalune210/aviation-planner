# Generate simple PWA icons (compass rose + airplane silhouette) with Pillow.
from PIL import Image, ImageDraw
import math
def icon(size, maskable=False):
    im = Image.new('RGBA', (size, size), (11, 23, 36, 255))
    d = ImageDraw.Draw(im)
    c = size / 2; r = size * (0.36 if maskable else 0.44)
    d.ellipse([c - r, c - r, c + r, c + r], outline=(0, 200, 255, 255), width=max(2, size // 40))
    for a in range(0, 360, 30):
        rr1 = r * (0.82 if a % 90 else 0.7); t = math.radians(a)
        d.line([c + rr1 * math.sin(t), c - rr1 * math.cos(t), c + r * math.sin(t), c - r * math.cos(t)], fill=(0, 200, 255, 255), width=max(1, size // 80))
    s = r * 0.75
    pts = [(0, -1), (0.12, -0.75), (0.12, -0.25), (0.95, 0.2), (0.95, 0.35), (0.12, 0.15), (0.1, 0.65), (0.38, 0.85), (0.38, 0.97), (0, 0.9),
           (-0.38, 0.97), (-0.38, 0.85), (-0.1, 0.65), (-0.12, 0.15), (-0.95, 0.35), (-0.95, 0.2), (-0.12, -0.25), (-0.12, -0.75)]
    rot = math.radians(45)
    P = [(c + s * (x * math.cos(rot) - y * math.sin(rot)), c + s * (x * math.sin(rot) + y * math.cos(rot))) for x, y in pts]
    d.polygon(P, fill=(255, 0, 204, 255))
    return im
icon(192).save('public/icons/icon-192.png'); icon(512).save('public/icons/icon-512.png'); icon(512, True).save('public/icons/icon-512-maskable.png')
