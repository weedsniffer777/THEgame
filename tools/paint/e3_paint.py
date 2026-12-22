"""The surveillance plane's colour maps with the source's national markings, lettering and serials painted out.

  python3 -I tools/model/ground_pack.py <e3d.glb> originals/models/jets e3 2048
  python3 -I tools/paint/e3_paint.py originals/models/jets

Inside a box round each marking (pixel boxes on the source's own maps), whatever isn't the plain grey paint (dark
lettering, the roundels' black, white and red) is masked, grown a little and filled in from the paint round it.
"""
import sys
import numpy as np, cv2

d = sys.argv[1].rstrip('/') + '/'
BOXES = {   # image -> [x0, y0, x1, y1] (its own pixels)
    3: [[70, 215, 125, 325], [185, 215, 240, 325], [68, 655, 108, 885], [196, 655, 236, 885]],   # fuselage: roundels, lettering
    5: [[72, 225, 135, 325], [384, 215, 440, 330]],                                                   # left wing
    9: [[76, 215, 128, 325], [376, 225, 432, 322]],                                                   # right wing
    6: [[122, 15, 168, 36], [342, 15, 388, 36]],                                                      # serials
}
# the way to look for clean paint from a masked pixel: along the fuselage's bands, along the wings' tone stripes
def along(i, x0, x1):
    if i == 3: return (0.0, 1.0)
    if i in (5, 9): return (-0.39, 1.0) if (x0 + x1) / 2 < 256 else (0.39, 1.0)
    return None
for i, boxes in BOXES.items():
    p = f'{d}e3_{i}.jpg'
    im = cv2.imread(p)
    bg = cv2.medianBlur(im, 31).astype(int)
    odd = np.abs(im.astype(int) - bg).max(2) > 14
    out = im.copy()
    for x0, y0, x1, y1 in boxes:
        m = np.zeros(odd.shape, np.uint8); m[y0:y1, x0:x1] = odd[y0:y1, x0:x1] * 255
        m = cv2.dilate(m, np.ones((7, 7), np.uint8)) > 0
        v = along(i, x0, x1)
        if v is None: out = cv2.inpaint(out, m.astype(np.uint8) * 255, 6, cv2.INPAINT_TELEA); continue
        # each masked pixel takes the nearest clean pixel up or down that line (the paint the marking was laid over)
        H, W = m.shape; n = np.hypot(*v); vx, vy = v[0] / n, v[1] / n
        for y, x in zip(*np.nonzero(m)):
            for k in range(1, 400):
                done = False
                for sg in (1, -1):
                    xx, yy = int(round(x + sg * vx * k)), int(round(y + sg * vy * k))
                    if 0 <= xx < W and 0 <= yy < H and not m[yy, xx]: out[y, x] = im[yy, xx]; done = True; break
                if done: break
    cv2.imwrite(p, out, [cv2.IMWRITE_JPEG_QUALITY, 92])
    print('painted', p)
