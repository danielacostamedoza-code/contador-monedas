"""Recorta monedas individuales (con máscara circular) de las fotos de una sola denominación."""
import cv2, numpy as np, json, os, sys
B='/mnt/project-files/contador-monedas/dataset/crudas/'
OUT='/home/user/entrenamiento/recortes'
fotos=[]  # (ruta, etiqueta, n_monedas)
L2={"foto01":"10","foto02":"1","foto03":"1","foto04":"2","foto05":"2","foto06":"5","foto07":"5","foto08":"5","foto09":"10"}
for k,v in L2.items(): fotos.append((B+f'lote2/{k}.jpg',v,1))
for i in range(2,17):
    lab='10' if i<=7 else ('5' if i<=13 else '2'); fotos.append((B+f'lote3/a{i:02d}.jpg',lab,2))
# b03, b04, b08, b10 y b11 (lado del águila) quedan fuera hasta que Daniel confirme su denominación.
for i,lab in ((5,'1'),(6,'1'),(7,'1'),(9,'2')): fotos.append((B+f'lote3/b{i:02d}.jpg',lab,2))

def detectar(im,n):
    """Busca círculos y, entre los concéntricos, se queda con el más grande:
    así se toma la moneda completa y no solo su centro."""
    h,w=im.shape[:2]; s=800/max(h,w); p=cv2.resize(im,None,fx=s,fy=s)
    g=cv2.GaussianBlur(cv2.cvtColor(p,cv2.COLOR_BGR2GRAY),(7,7),1.5)
    corto=min(p.shape[:2])
    cands=[]
    for p2 in (60,50,42,35,28):
        c=cv2.HoughCircles(g,cv2.HOUGH_GRADIENT,1.2,corto*0.03,param1=100,param2=p2,minRadius=int(corto*0.08),maxRadius=int(corto*0.45))
        if c is not None: cands=c[0].tolist()
        if len(cands)>=n*2: break
    grupos=[]
    for x,y,r in cands:  # orden de votos
        for gp in grupos:
            X,Y,R=gp['c']
            if np.hypot(x-X,y-Y)<0.35*max(r,R):
                gp['votos']+=1
                if r>R and r<R*1.45: gp['c']=(x,y,r)
                break
        else: grupos.append({'c':(x,y,r),'votos':1,'orden':len(grupos)})
    grupos.sort(key=lambda g:g['orden'])
    return [(x/s,y/s,r/s) for x,y,r in [g['c'] for g in grupos[:n]]]

os.makedirs(OUT,exist_ok=True); meta=[]; tiles=[]
for ruta,lab,n in fotos:
    im=cv2.imread(ruta); cs=detectar(im,n)
    for j,(x,y,r) in enumerate(cs):
        r2=int(r*1.03); x,y=int(x),int(y)
        x0,y0,x1,y1=max(0,x-r2),max(0,y-r2),min(im.shape[1],x+r2),min(im.shape[0],y+r2)
        cr=im[y0:y1,x0:x1].copy(); m=np.zeros(cr.shape[:2],np.uint8)
        cv2.circle(m,(x-x0,y-y0),r2,255,-1); rgba=np.dstack([cr,m])
        nombre=f"{lab}_{os.path.basename(os.path.dirname(ruta))}_{os.path.basename(ruta)[:-4]}_{j}.png"
        cv2.imwrite(os.path.join(OUT,nombre),rgba); meta.append({"archivo":nombre,"clase":lab,"radio":float(r)})
        t=cv2.resize(cr,(120,120)); cv2.putText(t,lab+' '+nombre.split('_',1)[1][:10],(4,20),0,0.45,(0,0,255),2); tiles.append(t)
    if len(cs)<n: print('FALTAN',ruta,len(cs),'de',n)
json.dump(meta,open(OUT+'/meta.json','w'),indent=1)
while len(tiles)%10: tiles.append(np.zeros((120,120,3),np.uint8))
cv2.imwrite('/tmp/claude-0/recortes.jpg',np.vstack([np.hstack(tiles[i:i+10]) for i in range(0,len(tiles),10)]))
print(len(meta),'recortes')
