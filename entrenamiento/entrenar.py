from ultralytics import YOLO
import sys
m = YOLO('yolo11n.pt')
m.train(data='datos/monedas.yaml', imgsz=512, epochs=int(sys.argv[1]), batch=16, workers=4, device='cpu',
        patience=10, project='/home/user/entrenamiento/runs', name='v1', exist_ok=True,
        hsv_h=0.0, hsv_s=0.2, hsv_v=0.3, degrees=0, fliplr=0.0, mosaic=0.5, plots=True, verbose=False)
