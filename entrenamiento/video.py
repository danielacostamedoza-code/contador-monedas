"""Cuadros de los videos de Daniel (cada uno con $1+$2+$5+$10 = $18) etiquetados con el modelo v3.
Solo se guardan los cuadros donde el modelo encuentra exactamente una moneda de cada denominación,
así la composición conocida valida la etiqueta."""
import cv2, os
from ultralytics import YOLO
RAIZ = '/home/user/entrenamiento'; OUT = f'{RAIZ}/video'
os.makedirs(f'{OUT}/images', exist_ok=True); os.makedirs(f'{OUT}/labels', exist_ok=True)
m = YOLO('/home/user/repo/modelo/monedas.onnx', task='detect')
ok = tot = 0
for v in ('v1', 'v2'):
    cap = cv2.VideoCapture(f'/mnt/project-files/contador-monedas/dataset/crudas/videos2/{v}.mp4')
    fps = cap.get(cv2.CAP_PROP_FPS) or 30; paso = max(1, int(fps / 3)); i = 0
    while True:
        bien, im = cap.read()
        if not bien: break
        i += 1
        if i % paso: continue
        tot += 1
        r = m.predict(im, imgsz=512, conf=0.5, verbose=False)[0]
        cls = sorted(int(c) for c in r.boxes.cls.tolist())
        if cls != [0, 1, 2, 3]: continue
        h, w = im.shape[:2]; s = 960 / max(h, w); im2 = cv2.resize(im, None, fx=s, fy=s)
        n = f'{v}_{i:05d}'; ok += 1
        cv2.imwrite(f'{OUT}/images/{n}.jpg', im2, [cv2.IMWRITE_JPEG_QUALITY, 90])
        with open(f'{OUT}/labels/{n}.txt', 'w') as fh:
            for c, b in zip(r.boxes.cls.tolist(), r.boxes.xywhn.tolist()): fh.write('%d %.6f %.6f %.6f %.6f\n' % (int(c), *b))
print(ok, 'de', tot, 'cuadros guardados')
