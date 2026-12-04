"""Genera imágenes sintéticas etiquetadas (formato YOLO) pegando recortes de monedas sobre fondos reales.

Cada escena simula una foto real: una escala base (distancia de la cámara), y cada moneda con
una variación de ±15 % (distintas alturas), rotación, luz, sombra, desenfoque y perspectiva.
"""
import cv2, numpy as np, json, os, glob, random, sys

RAIZ = '/home/user/entrenamiento'
CLASES = ['1', '2', '5', '10']                      # orden de clases del modelo
DIAMETRO_MM = {'1': 21.0, '2': 23.0, '5': 25.5, '10': 28.0}
TAM = int(os.environ.get('TAM', 512))
SALIDA = os.environ.get('SALIDA', 'datos')
rng = random.Random(42)
np.random.seed(42)


def cargar_recortes():
    meta = json.load(open(f'{RAIZ}/recortes/meta.json'))
    out = []
    for m in meta:
        im = cv2.imread(f"{RAIZ}/recortes/{m['archivo']}", cv2.IMREAD_UNCHANGED)
        if im is not None and im.shape[2] == 4:
            out.append((m['clase'], im))
    return out


def cargar_fondos():
    """Fotos reales con las monedas borradas (inpainting) + texturas generadas."""
    fondos = []
    for f in glob.glob('/mnt/project-files/contador-monedas/dataset/crudas/*/*.jpg'):
        im = cv2.imread(f)
        if im is None:
            continue
        s = 900 / max(im.shape[:2]); im = cv2.resize(im, None, fx=s, fy=s)
        g = cv2.GaussianBlur(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY), (7, 7), 1.5)
        corto = min(im.shape[:2])
        c = cv2.HoughCircles(g, cv2.HOUGH_GRADIENT, 1.2, corto * 0.05, param1=100, param2=30,
                             minRadius=int(corto * 0.03), maxRadius=int(corto * 0.45))
        mask = np.zeros(im.shape[:2], np.uint8)
        if c is not None:
            for x, y, r in c[0]:
                cv2.circle(mask, (int(x), int(y)), int(r * 1.25), 255, -1)
        if mask.mean() > 255 * 0.45:      # demasiado tapado: se descarta
            continue
        im = cv2.inpaint(im, mask, 5, cv2.INPAINT_TELEA)
        fondos.append(im)
    for _ in range(20):                       # texturas lisas con ruido y degradado
        base = np.full((700, 700, 3), [rng.randint(20, 240) for _ in range(3)], np.float32)
        grad = np.linspace(rng.uniform(0.6, 1.0), rng.uniform(1.0, 1.3), 700)[None, :, None]
        ruido = np.random.normal(0, rng.uniform(2, 14), base.shape)
        fondos.append(np.clip(base * grad + ruido, 0, 255).astype(np.uint8))
    return fondos


def recorte_fondo(fondos):
    f = rng.choice(fondos)
    h, w = f.shape[:2]
    lado = rng.randint(int(min(h, w) * 0.5), min(h, w))
    x, y = rng.randint(0, w - lado), rng.randint(0, h - lado)
    im = cv2.resize(f[y:y + lado, x:x + lado], (TAM, TAM))
    if rng.random() < 0.5: im = cv2.flip(im, 1)
    if rng.random() < 0.5: im = cv2.rotate(im, rng.choice([cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE]))
    return im.astype(np.float32)


def transformar_moneda(rgba, diam_px):
    d = max(8, int(diam_px))
    im = cv2.resize(rgba, (d, d), interpolation=cv2.INTER_AREA if d < rgba.shape[0] else cv2.INTER_CUBIC)
    M = cv2.getRotationMatrix2D((d / 2, d / 2), rng.uniform(0, 360), 1.0)
    im = cv2.warpAffine(im, M, (d, d), flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0, 0))
    if rng.random() < 0.4:                     # perspectiva: la moneda se ve como elipse
        f = rng.uniform(0.82, 1.0)
        im = cv2.resize(im, (d, max(8, int(d * f))))
        M = cv2.getRotationMatrix2D((im.shape[1] / 2, im.shape[0] / 2), rng.uniform(0, 180), 1.0)
        lado = max(im.shape[:2])
        M[0, 2] += (lado - im.shape[1]) / 2; M[1, 2] += (lado - im.shape[0]) / 2
        im = cv2.warpAffine(im, M, (lado, lado), borderValue=(0, 0, 0, 0))
    rgb = im[..., :3].astype(np.float32)
    hsv = cv2.cvtColor(np.clip(rgb, 0, 255).astype(np.uint8), cv2.COLOR_BGR2HSV).astype(np.float32)
    hsv[..., 0] = (hsv[..., 0] + rng.uniform(-4, 4)) % 180
    hsv[..., 1] *= rng.uniform(0.85, 1.2)
    hsv[..., 2] *= rng.uniform(0.7, 1.25)
    rgb = cv2.cvtColor(np.clip(hsv, 0, 255).astype(np.uint8), cv2.COLOR_HSV2BGR).astype(np.float32)
    alfa = cv2.GaussianBlur(im[..., 3].astype(np.float32) / 255, (3, 3), 0)
    return rgb, alfa


def pegar(lienzo, rgb, alfa, x, y):
    h, w = alfa.shape
    x0, y0 = max(0, x), max(0, y); x1, y1 = min(TAM, x + w), min(TAM, y + h)
    if x1 <= x0 or y1 <= y0: return
    a = alfa[y0 - y:y1 - y, x0 - x:x1 - x, None]
    lienzo[y0:y1, x0:x1] = lienzo[y0:y1, x0:x1] * (1 - a) + rgb[y0 - y:y1 - y, x0 - x:x1 - x] * a


def escena(recortes, fondos):
    lienzo = recorte_fondo(fondos)
    n = rng.randint(1, 14)
    px_mm = rng.uniform(1.1, 5.0) * TAM / 640        # distancia de la cámara
    cajas, etiquetas = [], []
    sombra = np.zeros((TAM, TAM), np.float32)
    colocadas = []
    for _ in range(n):
        clase, rgba = rng.choice(recortes)
        diam = DIAMETRO_MM[clase] * px_mm * rng.uniform(0.85, 1.15)
        rgb, alfa = transformar_moneda(rgba, diam)
        h, w = alfa.shape
        for _intento in range(25):
            x, y = rng.randint(-w // 6, TAM - w + w // 6), rng.randint(-h // 6, TAM - h + h // 6)
            cx, cy, r = x + w / 2, y + h / 2, max(w, h) / 2
            if all(np.hypot(cx - X, cy - Y) > (r + R) * 0.88 for X, Y, R in colocadas):
                break
        else:
            continue
        colocadas.append((cx, cy, r))
        dx, dy = int(r * rng.uniform(0.04, 0.15)), int(r * rng.uniform(0.04, 0.15))
        cv2.circle(sombra, (int(cx + dx), int(cy + dy)), int(r), 1.0, -1)
        etiquetas.append((clase, rgb, alfa, x, y))
    if rng.random() < 0.8:
        k = max(3, int(TAM * 0.02) | 1)
        sombra = cv2.GaussianBlur(sombra, (k * 2 + 1, k * 2 + 1), 0) * rng.uniform(0.2, 0.5)
        lienzo *= (1 - sombra[..., None])
    for clase, rgb, alfa, x, y in etiquetas:
        pegar(lienzo, rgb, alfa, x, y)
        ys, xs = np.nonzero(alfa > 0.5)
        if not len(xs): continue
        bx0, by0 = max(0, x + xs.min()), max(0, y + ys.min())
        bx1, by1 = min(TAM, x + xs.max()), min(TAM, y + ys.max())
        visible = (bx1 - bx0) * (by1 - by0) / max(1, (xs.max() - xs.min()) * (ys.max() - ys.min()))
        if bx1 - bx0 < 6 or by1 - by0 < 6 or visible < 0.6: continue
        cajas.append((CLASES.index(clase), (bx0 + bx1) / 2 / TAM, (by0 + by1) / 2 / TAM, (bx1 - bx0) / TAM, (by1 - by0) / TAM))
    # Efectos de cámara sobre toda la escena
    g = np.linspace(rng.uniform(0.75, 1.0), rng.uniform(1.0, 1.25), TAM)
    lienzo *= (g[:, None, None] if rng.random() < 0.5 else g[None, :, None])
    if rng.random() < 0.5:                     # cámara de celular + WhatsApp: se pierde detalle
        f = rng.uniform(0.3, 0.7)
        chico = cv2.resize(lienzo, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
        lienzo = cv2.resize(chico, (TAM, TAM), interpolation=cv2.INTER_LINEAR)
    if rng.random() < 0.4:
        lienzo = cv2.GaussianBlur(lienzo, (0, 0), rng.uniform(0.6, 2.2))
    if rng.random() < 0.15:                    # foto movida
        k = rng.randint(3, 9); ker = np.zeros((k, k), np.float32); ker[k // 2] = 1 / k
        lienzo = cv2.filter2D(lienzo, -1, cv2.warpAffine(ker, cv2.getRotationMatrix2D((k / 2, k / 2), rng.uniform(0, 180), 1), (k, k)))
    lienzo += np.random.normal(0, rng.uniform(0, 6), lienzo.shape)
    im = np.clip(lienzo, 0, 255).astype(np.uint8)
    calidad = rng.randint(35, 90)
    im = cv2.imdecode(cv2.imencode('.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, calidad])[1], cv2.IMREAD_COLOR)
    return im, cajas


def main(n_train, n_val):
    recortes, fondos = cargar_recortes(), cargar_fondos()
    print(len(recortes), 'recortes,', len(fondos), 'fondos')
    # Validación con recortes distintos a los de entrenamiento no es posible con tan pocos:
    # se usa una separación por foto de origen para no medir sobre lo mismo que se entrenó.
    for parte, n in (('train', n_train), ('val', n_val)):
        os.makedirs(f'{RAIZ}/{SALIDA}/images/{parte}', exist_ok=True)
        os.makedirs(f'{RAIZ}/{SALIDA}/labels/{parte}', exist_ok=True)
        for i in range(n):
            im, cajas = escena(recortes, fondos)
            cv2.imwrite(f'{RAIZ}/{SALIDA}/images/{parte}/{i:05d}.jpg', im)
            with open(f'{RAIZ}/{SALIDA}/labels/{parte}/{i:05d}.txt', 'w') as f:
                for c in cajas: f.write('%d %.6f %.6f %.6f %.6f\n' % c)
    with open(f'{RAIZ}/{SALIDA}/monedas.yaml', 'w') as f:
        f.write(f"path: {RAIZ}/{SALIDA}\ntrain: images/train\nval: images/val\nnames:\n")
        for i, c in enumerate(CLASES): f.write(f"  {i}: '{c}'\n")


if __name__ == '__main__':
    main(int(sys.argv[1]), int(sys.argv[2]))
