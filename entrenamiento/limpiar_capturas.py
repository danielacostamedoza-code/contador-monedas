"""Quita de las capturas de pantalla de la app lo que dibuja encima (círculos verdes, etiquetas,
botón de lámpara, avisos) y deja solo la imagen de la cámara, para usarla al entrenar."""
import cv2, numpy as np, sys, os
U = '/mnt/user-data/uploads/'
FOTOS = {  # escena: archivos
    'A': ['22659f60-1000350335.jpg', 'f60291aa-1000350336.jpg', 'ad1e3c68-1000350337.jpg', '71b2b02a-1000350338.jpg', '0870171d-1000350339.jpg'],
    'B': ['57442f5c-image.jpg', '5de5b8e0-image.jpg', 'bce85436-image.jpg'],
    'C': ['880ea00c-1000350392.jpg', '4ade54a4-1000350391.jpg', '739c1990-1000350390.jpg'],
    'D': ['0fb26afb-1000350246.jpg'],
}
OUT = 'capturas'
for esc, fs in FOTOS.items():
    for i, f in enumerate(fs):
        im = cv2.imread(U + f)
        im = cv2.resize(im, (1080, 2400)) if im.shape[:2] != (2400, 1080) else im
        c = im[548:1906].copy()
        b, g, r = [c[..., k].astype(int) for k in range(3)]
        verde = (g > 140) & (g - r > 60) & (g - b > 20)
        amarillo = (r > 200) & (g > 150) & (b < 120) & (r - b > 100)
        mx = np.maximum(np.maximum(r, g), b); mn = np.minimum(np.minimum(r, g), b)
        oscuro = ((mx < 95) & (mx - mn < 30)).astype(np.uint8)
        mask = (verde | amarillo).astype(np.uint8) * 255
        for dil, (wmax, fill) in ((1, (600, 0.5)), (5, (260, 0.4)), (3, (300, 0.45))):
            o = cv2.dilate(oscuro, np.ones((dil, dil), np.uint8)) if dil > 1 else oscuro
            n, lab, st, _ = cv2.connectedComponentsWithStats(o)
            for k in range(1, n):
                x, y, w, h, a = st[k]
                if 25 <= h <= 120 and 35 <= w <= wmax and a / (w * h) > fill:   # etiqueta o aviso
                    cv2.rectangle(mask, (x - 6, y - 6), (x + w + 6, y + h + 6), 255, -1)
        # texto blanco rodeado de fondo oscuro (etiquetas que tocan la moneda)
        blanco = (mn > 215)
        fr = cv2.blur(oscuro.astype(np.float32), (17, 17))
        semilla = (blanco & (fr > 0.55)).astype(np.uint8)
        n, lab, st, _ = cv2.connectedComponentsWithStats(cv2.dilate(semilla, np.ones((9, 25), np.uint8)))
        for k in range(1, n):
            x, y, w, h, a = st[k]
            if h <= 80 and w <= 200:
                cv2.rectangle(mask, (x - 12, y - 14), (x + w + 12, y + h + 14), 255, -1)
        H, W = mask.shape
        cv2.rectangle(mask, (W - 190, 0), (W, 190), 255, -1)      # botón de lámpara
        mask = cv2.dilate(mask, np.ones((7, 7), np.uint8))
        limpio = cv2.inpaint(c, mask, 7, cv2.INPAINT_TELEA)
        cv2.imwrite(f'{OUT}/{esc}{i}.jpg', limpio, [cv2.IMWRITE_JPEG_QUALITY, 93])
print('ok')
