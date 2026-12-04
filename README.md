# Contador de monedas

Web app que cuenta monedas mexicanas (10¢, 50¢, $1, $2, $5, $10, $20) en tiempo real con la cámara del celular y muestra el importe total. Proyecto escolar.

**Abrir la app:** https://danielacostamedoza-code.github.io/contador-monedas/ (celular)  
**Vista para la laptop:** https://danielacostamedoza-code.github.io/contador-monedas/visor.html

Modelo v2 (YOLO11n, $1/$2/$5/$10): 96 % de monedas bien clasificadas (51 de 53) en fotos que no vio al entrenar.

## Estado
- **Modo de respaldo (listo):** detección clásica con OpenCV.js. Busca círculos, distingue la familia de cada moneda por su color (anillo dorado o plateado) y la denominación por su tamaño. El tamaño se estima solo o se calibra tocando una moneda conocida.
- **Modo IA (en camino):** detector YOLO entrenado con fotos propias. Reconoce cada moneda por su diseño, así que funciona aunque estén a distintas alturas.

## Cómo probarla
```bash
python3 -m http.server 8000
# abre http://localhost:8000 en la computadora
```
En el celular, la cámara solo funciona en una página https, por ejemplo GitHub Pages. Sin cámara, usa el botón **Foto** para analizar una imagen.

## Resiliencia
- La detección corre en un Web Worker vigilado: si se cuelga o se cae, se reinicia solo con espera creciente.
- La cámara se reconecta sola, prueba primero la trasera y luego cualquiera, y se libera al salir de la app.
- El total se estabiliza con la mediana de los últimos 7 análisis.
- Un service worker guarda la app y OpenCV para usarla sin internet.
- Si la primera pasada no encuentra círculos, hace una segunda con un umbral más permisivo.
- Si el almacenamiento falla (por ejemplo en modo privado), la app sigue funcionando.

## Pruebas
```bash
node --test test/clasificador.test.js
```
