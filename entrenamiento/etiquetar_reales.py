"""Etiqueta automáticamente las fotos reales de mezcla usando lo que ya sabemos:
- composición confirmada por Daniel (lote1: 1x$10, 3x$5, 2x$2, 2x$1; $36: 2 de cada una)
- el $10 tiene el ANILLO dorado (mancha dorada con hueco); las demás tienen el CENTRO dorado
- entre las de centro dorado, el orden de tamaño es $5 > $2 > $1
Genera etiquetas YOLO y un mosaico para revisarlas a ojo."""
import cv2, numpy as np, os, json
B='/mnt/project-files/contador-monedas/dataset/crudas/'
CL=['1','2','5','10']
casos=[(f'lote1/foto{i:02d}.jpg',{'10':1,'5':3,'2':2,'1':2}) for i in range(1,15) if i not in (7,8)]
casos+=[(f,{'10':2,'5':2,'2':2,'1':2}) for f in ('lote3/a01.jpg','lote3/b01.jpg','lote3/b02.jpg')]
OUT='reales'; os.makedirs(f'{OUT}/images',exist_ok=True); os.makedirs(f'{OUT}/labels',exist_ok=True)
tiles=[]; resumen={}
for f,comp in casos:
    im=cv2.imread(B+f); h,w=im.shape[:2]
    hsv=cv2.cvtColor(cv2.GaussianBlur(im,(5,5),0),cv2.COLOR_BGR2HSV)
    m=cv2.inRange(hsv,(8,55,70),(38,255,255))
    m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((7,7),np.uint8))
    cnts,hier=cv2.findContours(m,cv2.RETR_CCOMP,cv2.CHAIN_APPROX_SIMPLE)
    blobs=[]
    for i,c in enumerate(cnts):
        if hier[0][i][3]!=-1: continue   # solo contornos externos
        a=cv2.contourArea(c); (x,y),r=cv2.minEnclosingCircle(c)
        if a<150 or r<8: continue
        circ=a/(np.pi*r*r)
        if circ<0.45: continue
        # hueco: área rellena vs. área de la mancha en la máscara
        mm=np.zeros(m.shape,np.uint8); cv2.drawContours(mm,[c],-1,255,-1)
        llena=cv2.countNonZero(cv2.bitwise_and(m,mm))/max(1,cv2.countNonZero(mm))
        blobs.append(dict(x=x,y=y,r=r,llena=llena,area=a))
    n10=comp['10']; n_otros=sum(comp.values())-n10
    if blobs:   # descarta manchas de tamaño absurdo (ropa, reflejos)
        med=float(np.median([b['r'] for b in blobs]))
        blobs=[b for b in blobs if 0.5*med<=b['r']<=1.9*med]
    blobs.sort(key=lambda b:b['llena'])
    if blobs and min(b['llena'] for b in blobs[:n10] or [1])>0.9:
        # Con luz cálida el centro plateado del $10 también se ve dorado: se usa el tamaño.
        diez=sorted(blobs,key=lambda b:-b['area'])[:n10]
    else:
        diez=sorted(blobs[:n10],key=lambda b:-b['r']) if n10 else []
    otros=sorted([b for b in blobs if b not in diez],key=lambda b:-b['area'])[:n_otros]
    otros.sort(key=lambda b:-b['r'])
    etiquetas=[]
    for b in diez: etiquetas.append(('10',b['x'],b['y'],b['r']*1.04))
    orden=['5']*comp['5']+['2']*comp['2']+['1']*comp['1']
    for b,lab in zip(otros,orden): etiquetas.append((lab,b['x'],b['y'],b['r']/0.72))
    ok=len(diez)==n10 and len(otros)==n_otros
    resumen[f]={'ok':ok,'blobs':len(blobs),'llena10':[round(b['llena'],2) for b in diez],'llena_otros_min':round(min([b['llena'] for b in otros] or [0]),2)}
    nombre=f.replace('/','_')
    if not ok:
        print('SE OMITE', f); continue
    cv2.imwrite(f'{OUT}/images/{nombre}',im)
    with open(f'{OUT}/labels/{nombre[:-4]}.txt','w') as fh:
        for lab,x,y,r in etiquetas: fh.write('%d %.6f %.6f %.6f %.6f\n'%(CL.index(lab),x/w,y/h,2*r/w,2*r/h))
    vis=im.copy()
    for lab,x,y,r in etiquetas:
        cv2.circle(vis,(int(x),int(y)),int(r),(0,255,0),2); cv2.putText(vis,lab,(int(x-r),int(y-r)),0,1.0,(0,0,255),3)
    # recorte centrado en las monedas
    xs=[e[1] for e in etiquetas] or [w/2]; ys=[e[2] for e in etiquetas] or [h/2]
    cx,cy=int(np.mean(xs)),int(np.mean(ys)); L=int(max(300,max(xs)-min(xs)+250,max(ys)-min(ys)+250))
    x0,y0=max(0,cx-L//2),max(0,cy-L//2); t=cv2.resize(vis[y0:y0+L,x0:x0+L],(400,400))
    cv2.putText(t,nombre+(' OK' if ok else ' REVISAR'),(5,20),0,0.55,(255,0,0),2); tiles.append(t)
while len(tiles)%5: tiles.append(np.zeros((400,400,3),np.uint8))
cv2.imwrite('/tmp/claude-0/etiquetas_reales.jpg',np.vstack([np.hstack(tiles[i:i+5]) for i in range(0,len(tiles),5)]))
for k,v in resumen.items(): print(k,v)
