"""Mide el modelo con fotos REALES de mezclas (que no se usaron para entrenar).
Compara el total en pesos que calcula el modelo contra el total real."""
import sys, json, glob, os
from ultralytics import YOLO
import cv2

VALOR = {'1': 1, '2': 2, '5': 5, '10': 10}
B = '/mnt/project-files/contador-monedas/dataset/crudas/'
casos = []
for i in range(1, 15):
    if i in (7, 8):  # movidas           # movidas, descartadas
        continue
    casos.append((B + f'lote1/foto{i:02d}.jpg', {'10': 1, '5': 3, '2': 2, '1': 2}))
for f in ('lote3/a01.jpg', 'lote3/b01.jpg', 'lote3/b02.jpg'):
    casos.append((B + f, {'10': 2, '5': 2, '2': 2, '1': 2}))
casos.append(('/home/user/contador-monedas/test/foto-ejemplo.png', {'5': 2, '2': 1, '1': 1, '10': 1}))
# SOLO_NO_VISTAS=1: deja únicamente fotos que el modelo v2 no vio al entrenar.
if os.environ.get('SOLO_NO_VISTAS'):
    no_vistas = ('lote1/foto11.jpg', 'lote1/foto12.jpg', 'lote1/foto13.jpg', 'lote1/foto14.jpg', 'lote3/a01.jpg', 'lote3/b01.jpg', 'foto-ejemplo.png')
    casos = [c for c in casos if c[0].endswith(no_vistas)]

modelo = YOLO(sys.argv[1])
conf = float(sys.argv[2]) if len(sys.argv) > 2 else 0.4
salida = sys.argv[3] if len(sys.argv) > 3 else '/tmp/claude-0/eval'
os.makedirs(salida, exist_ok=True)
ok_total = ok_monedas = total_real_monedas = 0
filas = []
for ruta, real in casos:
    r = modelo.predict(ruta, imgsz=int(os.environ.get('IMG',640)), conf=conf, iou=0.5, verbose=False)[0]
    pred = {}
    for c in r.boxes.cls.tolist():
        k = modelo.names[int(c)]; pred[k] = pred.get(k, 0) + 1
    t_real = sum(VALOR[k] * v for k, v in real.items())
    t_pred = sum(VALOR[k] * v for k, v in pred.items())
    aciertos = sum(min(pred.get(k, 0), v) for k, v in real.items())
    ok_monedas += aciertos; total_real_monedas += sum(real.values()); ok_total += (t_real == t_pred)
    filas.append((os.path.relpath(ruta, B) if ruta.startswith(B) else os.path.basename(ruta), t_real, t_pred, pred))
    cv2.imwrite(os.path.join(salida, os.path.basename(os.path.dirname(ruta)) + '_' + os.path.basename(ruta).rsplit('.', 1)[0] + '.jpg'), r.plot())
for f in filas:
    print(f'{f[0]:28s} real ${f[1]:>3}  modelo ${f[2]:>3}  {"OK" if f[1]==f[2] else "  "}  {f[3]}')
print(f'\nTotales exactos: {ok_total}/{len(casos)}   Monedas bien clasificadas: {ok_monedas}/{total_real_monedas} ({100*ok_monedas/total_real_monedas:.0f} %)')
json.dump({'exactos': ok_total, 'casos': len(casos), 'monedas_ok': ok_monedas, 'monedas': total_real_monedas, 'filas': filas},
          open(os.path.join(salida, 'resultado.json'), 'w'), indent=1, default=str)
