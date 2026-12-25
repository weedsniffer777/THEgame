# the square cover's finish: bright sky and hazy hills taken down to the portrait's blue (the grey jet left out by its lack of colour), burners warm
import numpy as np
from PIL import Image, ImageFilter
a=np.asarray(Image.open('big/c2_sqF_big.png').convert('RGB')).astype(np.float32)/255; H,W,_=a.shape
bl=lambda m,r:np.asarray(Image.fromarray((np.clip(m,0,1)*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)/255
ss=lambda x,p,q:(lambda t:t*t*(3-2*t))(np.clip((x-p)/(q-p),0,1))
r,g,b=a[...,0],a[...,1],a[...,2]; Y,X=np.mgrid[0:H,0:W].astype(np.float32); X/=W; Y/=H
box=ss(X,.637,.65)*(1-ss(X,.86,.9))*ss(Y,.425,.437)*(1-ss(Y,.578,.586))
sky=np.array([np.median(a[int(.40*H):int(.42*H),int(.7*W):int(.9*W),k]) for k in range(3)])
fl=np.clip((r-sky[0]-.02)/(1-sky[0]-.02),0,1)*box                        # the flame: what is redder than the sky behind it
bg=bl(ss(np.maximum(b,g)-r,.055,.15),1.2); bg=np.maximum(bg,ss(box,0,1)*(r>.55))
p=(1.72-.08*ss(Y,.5,1))[...,None]; d=a**p; L=(d@np.array([.3,.59,.11],np.float32))[...,None]; d=(L+(d-L)*.96)*np.array([.97,1.035,.985],np.float32)
hill=ss(Y,.58,.72)[...,None]; loc=np.stack([bl(d[...,k],40) for k in range(3)],-1); d=d+(d-loc)*(.15+.35*hill)   # the haze's lost contrast
j=.46+(a-.44)*1.16; m=bg[...,None]; s=j*(1-m)+d*m
f=bl(fl,2.5)[...,None]; t=lambda c:np.array(c,np.float32)
col=t([.95,.42,.22])+(t([1,.66,.30])-t([.95,.42,.22]))*ss(f,.1,.45); col=col+(t([1,.95,.80])-col)*ss(f,.35,.95)
al=np.clip(f*1.5,0,1)**.9; s=s*(1-al)+col*al
gl=sum(bl(fl,q)*w for q,w in ((16,.28),(45,.25)))[...,None]*(1-al)*m; s=1-(1-np.clip(s,0,1))*(1-gl*t([1,.5,.2]))
im=Image.fromarray((np.clip(s,0,1)*255).astype(np.uint8)); im.save('out/cover_square_1600x1600.png'); im.resize((800,800),Image.LANCZOS).filter(ImageFilter.UnsharpMask(.8,45,2)).save('out/cover_square_800x800.png')
