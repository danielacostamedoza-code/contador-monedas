from ultralytics import YOLO
import sys
m = YOLO(sys.argv[4] if len(sys.argv)>4 else 'yolo11n.pt')
m.train(data=sys.argv[2] if len(sys.argv)>2 else 'datos/monedas.yaml', imgsz=512, epochs=int(sys.argv[1]), batch=16, workers=4, device='cpu',
        patience=10, project='/home/user/entrenamiento/runs', name=sys.argv[3] if len(sys.argv)>3 else 'v1', exist_ok=True,
        hsv_h=0.0, hsv_s=0.2, hsv_v=0.3, degrees=0, fliplr=0.0, mosaic=0.5, plots=True, verbose=False)
