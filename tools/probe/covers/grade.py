# the covers' finish: contrast, a deeper sky, burners warm (they show violet over blue), a soft glow, light vignette; full size and the store's size
import numpy as np, sys
from PIL import Image, ImageFilter
OUT={'sqF':('cover_square',(800,800)),'sqA':('cover_square',(800,800)),'sqB':('cover_square_alt',(800,800)),'ptA':('cover_portrait',(800,1200))}
BOX={'sqF':(.72,.51,.16),'sqA':(.335,.325,.11),'ptA':(.32,.47,.15)}
W3=np.array([.2126,.7152,.0722],np.float32); bl=lambda m,r:np.asarray(Image.fromarray((np.clip(m,0,1)*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)/255
for n in sys.argv[1:]:
    o,(tw,th)=OUT[n]; a=np.asarray(Image.open(f'big/c2_{n}_big.png').convert('RGB')).astype(np.float32)/255; H,W,_=a.shape
    r,g,b=a[...,0],a[...,1],a[...,2]
    fl=np.clip((np.minimum(r,b)-g)*13-.22,0,1); fl=np.clip(bl(fl,5)*2.2,0,1)          # violet = burner
    cx,cy,rr=BOX[n]; Y,X=np.mgrid[0:H,0:W]; fl=fl*np.clip((1-np.hypot(X/W-cx,(Y-cy*H)/W)/rr)*4,0,1)
    a=a**2.2*1.08; lum0=a@W3; a=a*(1+.18*np.exp(-lum0/.07))[...,None]; lum=a@W3
    blue=np.clip((a[...,2]-a[...,0]*1.25)*3.2,0,1)*np.clip((lum-.12)*5,0,1)*(1-fl); y=np.linspace(1,.35,H)[:,None]; k=(bl(blue,4)*.62*y)[...,None]
    a=a*(1-k)+a*np.array([.30,.50,.80],np.float32)*k
    v=np.clip(lum*2.6,0,1.6)[...,None]; warm=np.concatenate([v*1.15,v*.62,v*.22],-1)+np.clip(v-.75,0,1)*np.array([.5,.8,.9],np.float32); F=fl[...,None]
    a=a*(1-F)+warm*F; hot=fl*np.clip(lum*2,0,1)
    h=np.clip(sum(bl(hot,q)*w for q,w in ((8,.9),(22,.8),(50,.7))),0,.85)[...,None]*(1-np.clip(lum*fl,0,1))[...,None]; a=a*(1-h)+np.array([1.0,.40,.09],np.float32)*h
    hi=np.clip(a-.72,0,None).max(-1); a=a+sum(bl(hi*2,q) for q in (12,40))[...,None]*.09
    s=np.clip(a,0,None)**(1/2.2); s=.46+(s-.46)*1.17; s=np.where(s>.85,.85+(1-np.exp(-(s-.85)/.15))*.15,s); s=np.clip(s,0,1)
    L=(s@np.array([.3,.59,.11],np.float32))[...,None]; s=L+(s-L)*1.16
    yy,xx=np.mgrid[-1:1:H*1j,-1:1:W*1j]; s=s*(1-.16*np.clip((xx**2*.8+yy**2*.8)-.5,0,1.2)[...,None])
    im=Image.fromarray((np.clip(s,0,1)*255).astype(np.uint8)); im.save(f'out/{o}_{W}x{H}.png'); im.resize((tw,th),Image.LANCZOS).filter(ImageFilter.UnsharpMask(.8,45,2)).save(f'out/{o}_{tw}x{th}.png')
