# the three final covers: the Su-30 of the landscape a touch hazier, the HUD glass redone (its pale pane and rim taken out, a soft green glow in its place), then CrazyGames' sizes
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter as G, binary_dilation
I='/tmp/claude-0/-home-user/7521de27-0b34-51ee-9671-f78a0211944a/images/'; S='/tmp/claude-0/s/071836078970/scratchpad/'
def poly(size,pts,k=8,grow=0):
    x0=int(min(p[0] for p in pts))-40; y0=int(min(p[1] for p in pts))-40; w=int(max(p[0] for p in pts))+40-x0; h=int(max(p[1] for p in pts))+40-y0
    m=Image.new('L',(w*k,h*k)); q=[((x-x0)*k,(y-y0)*k) for x,y in pts]; d=ImageDraw.Draw(m); d.polygon(q,fill=255)
    if grow: d.line(q+q[:2],fill=255,width=int(2*grow*k),joint='curve')
    M=np.zeros((size[1],size[0])); M[y0:y0+h,x0:x0+w]=np.asarray(m.resize((w,h),Image.BOX))/255.; return M
def fill(a,hole,along=None):
    ys,xs=np.nonzero(hole); o=a.copy()
    if along is not None:
        dx,dy=along; n=np.hypot(dx,dy); dx/=n; dy/=n
        for y,x in zip(ys,xs):
            v=[]
            for s in (1,-1):
                t=0
                while hole[int(round(y+dy*t*s)),int(round(x+dx*t*s))]: t+=.5
                t+=1; v.append((a[int(round(y+dy*t*s)),int(round(x+dx*t*s))],t))
            o[y,x]=(v[0][0]*v[1][1]+v[1][0]*v[0][1])/(v[0][1]+v[1][1])
        return o
    y0,y1,x0,x1=ys.min()-3,ys.max()+4,xs.min()-3,xs.max()+4; p=o[y0:y1,x0:x1]; h=hole[y0:y1,x0:x1]; p[h]=p[~h].mean(0)
    for _ in range(3000):
        q=(np.roll(p,1,0)+np.roll(p,-1,0)+np.roll(p,1,1)+np.roll(p,-1,1))/4; p[h]=q[h]
    return o
def hud(a,glass,spot,along=None,grow=1.6,r=1.0,dim=1.0):
    size=(a.shape[1],a.shape[0]); hole=poly(size,glass,grow=grow)>.02
    b=fill(a,hole,along); m=G(poly(size,glass),.9*r)
    yy,xx=np.mgrid[:size[1],:size[0]]; cx=np.mean([p[0] for p in glass]); cy=np.mean([p[1] for p in glass]); R=np.sqrt(m.sum()/np.pi)
    d=np.hypot(xx-spot[0],yy-spot[1])/R
    pane=.09+.40*np.exp(-(d/.85)**2)                       # the green in the glass, strongest by the projector
    core=np.exp(-(d/.30)**2)*.42
    rim=np.clip(m-G(poly(size,[(cx+(x-cx)*.86,cy+(y-cy)*.86) for x,y in glass]),.9*r),0,1)*.05
    green=np.array([26,196,84.]); lite=np.array([150,255,170.])
    k=(m*pane*dim)[...,None]; b=b*(1-m*.08)[...,None]; b=b*(1-k)+green*k
    k=(m*np.clip(core*dim+rim,0,1))[...,None]; b=b*(1-k)+lite*k
    halo=G(m*(pane+core),R*.6)*(1-m)*.5*dim                # light spilling a little way round it
    b=255-(255-b)*(1-halo[...,None]*green/255)
    return b,hole
def load(n): return np.asarray(Image.open(I+n).convert('RGB')).astype(float)
out=[]
L=load('31.webp')
# the Su-30: its darks lifted toward the sky behind it, as air in front of it would
HAZE=0.13
Lum=L@np.array([.3,.59,.11]); w=np.zeros_like(Lum); w[118:530,165:940]=1; w=G(w,3)*np.clip((165-Lum)/90,0,1)
sky=np.array([150,200,228.]); L=L+(sky-L)*(w*HAZE)[...,None]
L,_=hud(L,[(1367.5,535.5),(1375,535.5),(1386,541.5),(1394,551),(1379,570.5),(1370,566),(1357,553),(1358,546)],(1372,557),grow=5)
# the signature under the canopy: a soft shade up from its bottom end, gone by about 60 % of the way up; its strokes sink into the paint with it
from scipy.ndimage import median_filter
def sign(L,shade=.17,sink=.5):
    x0,x1,y0,y1=1215,1470,590,745; A=L[y0:y1,x0:x1]; yy,xx=np.mgrid[y0:y1,x0:x1].astype(float)
    bot=679+(xx-1262)*.15; t=(bot-yy)/62                      # 0 at its bottom end, 1 at its top, along its slant
    up=np.clip(1-t/.62,0,1); up=up*up*(3-2*up)
    side=np.clip((xx-1238)/34,0,1)*np.clip((1462-xx)/36,0,1); below=np.clip(1+(t+.12)/.45,0,1); side=side*side*(3-2*side); below=below*below*(3-2*below)
    m=G(up*side*below,2.5); bg=np.stack([median_filter(A[...,k],13) for k in range(3)],-1); d=A-bg; lit=np.clip(d,0,None)*np.clip((26-d.max(-1,keepdims=True))/8,0,1)
    B=A-lit*(m*sink)[...,None]; L=L.copy(); L[y0:y1,x0:x1]=B*(1-shade*m)[...,None]; return L
L0=L; L=sign(L)
Q=load('32.webp'); Q,_=hud(Q,[(326,389.5),(331,387.5),(341,385.5),(344.5,388),(345.5,397),(340,402),(331,404),(329,402)],(338,398),grow=2)
P=load('33.webp'); P,_=hud(P,[(482.5,909.5),(488.5,909.5),(497,918.5),(487,929),(484,928),(477.5,918),(477.5,914)],(487,917),along=(23,28),grow=1.8)
for a,n,sz in ((L,'cover_landscape',(1920,1080)),(Q,'cover_square',(800,800)),(P,'cover_portrait',(800,1200))):
    im=Image.fromarray(np.clip(a+.5,0,255).astype('uint8'))
    if im.size!=sz: im=im.resize(sz,Image.LANCZOS)
    im.save(f'{S}final/{n}_{sz[0]}x{sz[1]}.png',optimize=True)
o=Image.new('RGB',(1800,1600))
def c(a,b): return Image.fromarray(np.clip(a,0,255).astype('uint8')).crop(b).resize((600,450),Image.LANCZOS)
for k,(a,n,b) in enumerate(((L,'31.webp',(1240,500,1400,620)),(Q,'32.webp',(270,340,430,460)),(P,'33.webp',(420,840,580,960)))): o.paste(c(load(n),b),(600*k,0)); o.paste(c(a,b),(600*k,455))
b=(150,100,1000,560)
for k,a in enumerate((load('31.webp'),L)): o.paste(Image.fromarray(np.clip(a,0,255).astype('uint8')).crop(b).resize((895,484),Image.LANCZOS),(905*k,920))
o.save(S+'e.jpg',quality=93)

b=(1180,560,1500,760)
o=Image.new('RGB',(1800,1130))
for k,a in enumerate((L0,L)): o.paste(Image.fromarray(np.clip(a,0,255).astype('uint8')).crop(b).resize((895,560),Image.LANCZOS),(905*k,0))
o.paste(Image.open(S+'final/cover_landscape_1920x1080.png').crop((560,240,1900,960)).resize((1040,559),Image.LANCZOS),(0,565)); o.paste(Image.open(S+'final/cover_landscape_1920x1080.png').resize((640,360),Image.LANCZOS),(1060,565))
o.save(S+'e2.jpg',quality=94)
