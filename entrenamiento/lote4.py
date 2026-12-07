"""Agrega la foto en vivo de Daniel (lote4/real-35.jpg, 7 monedas = $35):
- recortes de cada moneda para las escenas sintéticas (incluye el $1 y el $5 vistos por el águila)
- la foto completa, etiquetada, como imagen real de entrenamiento.
Las cajas salen del modelo v3 (ubica bien aunque se equivoque de clase) y la clase se asigna
por posición, según la lectura de la foto."""
import cv2, numpy as np, json, os
from ultralytics import YOLO
RAIZ = '/home/user/entrenamiento'
F = '/mnt/project-files/contador-monedas/dataset/crudas/lote4/real-35.jpg'
CL = ['1', '2', '5', '10']
# Posición (fracción del ancho y alto) -> denominación real
REAL = [((75, 216), '10'), ((181, 227), '10'), ((81, 286), '5'), ((153, 307), '5'),
        ((71, 390), '2'), ((121, 440), '2'), ((208, 390), '1')]
im = cv2.imread(F); h, w = im.shape[:2]; f = 640 / max(h, w)
m = YOLO('/home/user/repo/modelo/monedas.onnx', task='detect')
r = m.predict(F, imgsz=512, conf=0.5, verbose=False)[0]
cajas = r.boxes.xyxy.tolist()
assert len(cajas) >= 7, len(cajas)
meta = json.load(open(f'{RAIZ}/recortes/meta.json'))
os.makedirs(f'{RAIZ}/reales/images', exist_ok=True); os.makedirs(f'{RAIZ}/reales/labels', exist_ok=True)
lineas = []; usadas = set()
for (px, py), lab in REAL:
    X, Y = px / f, py / f
    i = min(range(len(cajas)), key=lambda k: (np.hypot((cajas[k][0] + cajas[k][2]) / 2 - X, (cajas[k][1] + cajas[k][3]) / 2 - Y)))
    assert i not in usadas; usadas.add(i)
    x0, y0, x1, y1 = cajas[i]; cx, cy = (x0 + x1) / 2, (y0 + y1) / 2; rr = (x1 - x0 + y1 - y0) / 4
    assert np.hypot(cx - X, cy - Y) < rr, (lab, cx, cy, X, Y)
    lineas.append('%d %.6f %.6f %.6f %.6f' % (CL.index(lab), cx / w, cy / h, (x1 - x0) / w, (y1 - y0) / h))
    r2 = int(rr * 1.02); X0, Y0 = int(cx - r2), int(cy - r2)
    cr = im[Y0:Y0 + 2 * r2, X0:X0 + 2 * r2].copy(); mk = np.zeros(cr.shape[:2], np.uint8)
    cv2.circle(mk, (r2, r2), r2, 255, -1)
    nombre = f'{lab}_lote4_real35_{i}.png'
    # Se repite cada recorte 3 veces en meta: son las únicas muestras del $1 por el águila.
    cv2.imwrite(f'{RAIZ}/recortes/{nombre}', np.dstack([cr, mk]))
    for _ in range(1): meta.append({'archivo': nombre, 'clase': lab, 'radio': rr})
json.dump(meta, open(f'{RAIZ}/recortes/meta.json', 'w'), indent=1)
cv2.imwrite(f'{RAIZ}/reales/images/lote4_real35.jpg', im)
open(f'{RAIZ}/reales/labels/lote4_real35.txt', 'w').write('\n'.join(lineas) + '\n')
vis = im.copy()
for l in lineas:
    c, x, y, bw, bh = l.split(); x, y, bw = float(x) * w, float(y) * h, float(bw) * w
    cv2.circle(vis, (int(x), int(y)), int(bw / 2), (0, 255, 0), 6); cv2.putText(vis, CL[int(c)], (int(x - bw / 2), int(y - bw / 2)), 0, 3, (0, 0, 255), 8)
cv2.imwrite('/tmp/claude-0/lote4.jpg', cv2.resize(vis, None, fx=0.2, fy=0.2))
print('ok', lineas)
