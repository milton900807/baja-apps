#!/usr/bin/env python3
"""PDR-1: experimental physically printed optical read-only digital disc.
Dependencies: numpy, Pillow, scipy. No network or music database required.
"""
import argparse, binascii, hashlib, math, struct
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

# GF(256), primitive polynomial 0x11d; roots alpha^0..alpha^63.
NSYM=64
K=191
N=255
EXP=[0]*512
LOG=[0]*256
a=1
for i in range(255):
    EXP[i]=a; LOG[a]=i
    a <<=1
    if a&256:a^=0x11d
for i in range(255,512):EXP[i]=EXP[i-255]
def mul(a,b):return EXP[LOG[a]+LOG[b]] if a and b else 0
def div(a,b):
    if not b:raise ZeroDivisionError
    return EXP[(LOG[a]-LOG[b])%255] if a else 0
def poly_mul(a,b):
    c=[0]*(len(a)+len(b)-1)
    for i,x in enumerate(a):
        for j,y in enumerate(b):c[i+j]^=mul(x,y)
    return c
# One generator per parity count. The original profiles use 64 parity bytes (RS(255,191));
# the HD profiles trade some of that for capacity and say so in their PROFILES entry.
_GENS={}
def gen(nsym):
    if nsym not in _GENS:
        g=[1]
        for i in range(nsym):g=poly_mul(g,[1,EXP[i]])
        _GENS[nsym]=g
    return _GENS[nsym]
GEN=gen(NSYM)
def enc(block,nsym=NSYM):
    k=N-nsym;g=gen(nsym)
    assert len(block)==k
    v=list(block)+[0]*nsym
    for i in range(k):
        x=v[i]
        if x:
            for j in range(1,len(g)):v[i+j]^=mul(g[j],x)
    return bytes(block)+bytes(v[k:])
def peval(p,x):
    y=0
    for c in p:y=mul(y,x)^c
    return y
def synd(v,nsym=NSYM):return [peval(v,EXP[i]) for i in range(nsym)]
def dec(block,nsym=NSYM):
    NSYM=nsym;K=N-nsym          # shadow the module defaults for the rest of this function
    v=list(block); s=synd(v,nsym)
    if not any(s):return bytes(v[:K]),0
    # Berlekamp-Massey: ascending coefficients, root at inverse error locator.
    C=[1]+[0]*NSYM; B=C.copy(); L=0; m=1; b=1
    for n in range(NSYM):
        d=s[n]
        for i in range(1,L+1):d^=mul(C[i],s[n-i])
        if not d:m+=1;continue
        T=C.copy(); coef=div(d,b)
        for i in range(NSYM+1-m):C[i+m]^=mul(coef,B[i])
        if 2*L<=n:L=n+1-L;B=T;b=d;m=1
        else:m+=1
    if L>NSYM//2:raise ValueError("uncorrectable RS block")
    pos=[]; X=[]
    for j in range(N):
        pwr=N-1-j; root=EXP[(-pwr)%255]
        if peval(C[:L+1][::-1],root)==0:pos.append(j);X.append(EXP[pwr])
    if len(pos)!=L:raise ValueError("RS locator roots did not match")
    # GF Gaussian elimination on first L syndromes to recover magnitudes.
    A=[]
    for i in range(L):
        A.append([EXP[(LOG[x]*i)%255] for x in X]+[s[i]])
    for j in range(L):
        p=next((i for i in range(j,L) if A[i][j]),None)
        if p is None:raise ValueError("singular RS correction")
        A[p],A[j]=A[j],A[p]
        q=A[j][j]; A[j]=[div(x,q) for x in A[j]]
        for i in range(L):
            if i==j:continue
            q=A[i][j]
            if q:A[i]=[x^mul(q,y) for x,y in zip(A[i],A[j])]
    for j,e in zip(pos,A):v[j]^=e[-1]
    if any(synd(v,nsym)):raise ValueError("RS correction failed")
    return bytes(v[:K]),L

# Encoding grid, in mm; x right, y down viewed from top.
PITCH=.5
PIP=.34
BASE=1.44
HEIGHT=.24
HEADER=struct.Struct(">4sBBII32s") # magic, ver, type, bytes, CRC32, SHA256
PROFILES={
    'record':{'radius':152.4,'grid':608,'inner':18.,'outer':140.,'marker':102.,'edge':149.5},
    'test':{'radius':45.,'grid':180,'inner':7.,'outer':35.,'marker':27.,'edge':43.},
    # HD: the same disc and the same fiducials, with more on it. Three changes, each of which
    # can be set back to the original value independently:
    #   pitch 0.38 mm (was 0.50) with a 0.26 mm dot (was 0.34): 1.73x the cells. A dot is now
    #       barely wider than a 0.2 mm nozzle's bead and the gap between dots is 0.12 mm, so
    #       this is the change a printer may refuse; print test-hd before record-hd.
    #   data from 12 to 148 mm radius (was 18 to 140): 1.13x the area.
    #   48 parity bytes per block (was 64), RS(255,207): corrects 24 bad bytes in 255 (was 32).
    'record-hd':{'radius':152.4,'grid':800,'inner':12.,'outer':148.,'marker':102.,'edge':149.5,'pitch':.38,'pip':.26,'nsym':48,'marks':[7,5,5,5]},
    'test-hd':{'radius':45.,'grid':236,'inner':7.,'outer':35.,'marker':27.,'edge':43.,'pitch':.38,'pip':.26,'nsym':48,'marks':[5,3,3,3]},
}
def geom(profile):
    """(pitch mm, dot mm, parity bytes per block, data bytes per block) for a profile."""
    p=PROFILES[profile];nsym=p.get('nsym',NSYM)
    return p.get('pitch',PITCH),p.get('pip',PIP),nsym,N-nsym
def layout(profile):
    p=PROFILES[profile]
    dim=p['grid']; q=(np.arange(dim)+.5-dim/2)*geom(profile)[0]
    X,Y=np.meshgrid(q,q)
    R=X*X+Y*Y
    data=(R>=p['inner']**2)&(R<=p['outer']**2)
    # Four large square registration marks; Northwest is distinct.
    mark=np.zeros_like(data)
    m=p['marker']; factor=1 if profile=='record' else .72
    coords=[(-m,-m),(m,-m),(m,m),(-m,m)]
    sizes=p.get('marks',[7,5,5,5] if profile=='record' else [5,3,3,3])
    for (x,y),w in zip(coords,sizes):
        mark |= (abs(X-x)<w/2)&(abs(Y-y)<w/2)
        data &= ~((abs(X-x)<w/2+1)&(abs(Y-y)<w/2+1))
    # Permute data cell locations; spread scratches across codewords.
    spots=np.flatnonzero(data.ravel())
    rng=np.random.Generator(np.random.PCG64(0x50445231))
    spots=spots[rng.permutation(len(spots))]
    blocks=len(spots)//(N*8)
    spots=spots[:blocks*N*8]
    whitening=rng.integers(0,2,size=len(spots),dtype=np.uint8)
    return spots,white(whitening),mark,data,blocks
def white(z):return z
def capacity(profile):
    *_,blocks=layout(profile)
    return blocks*geom(profile)[3]-HEADER.size
def encode(payload,kind,profile):
    spots,whiten,mark,data,blocks=layout(profile)
    _,_,nsym,K=geom(profile)
    if len(payload)>capacity(profile):raise ValueError(f"payload {len(payload)} > {capacity(profile)}")
    h=HEADER.pack(b'PDR1',1,kind,len(payload),binascii.crc32(payload)&0xffffffff,hashlib.sha256(payload).digest())
    raw=(h+payload).ljust(blocks*K,b'\x00')
    code=np.array([np.frombuffer(enc(raw[i:i+K],nsym),dtype=np.uint8) for i in range(0,len(raw),K)])
    # column-major byte interleaving plus random cell mapping.
    bits=np.unpackbits(code.T.ravel()) ^ whiten
    dim=PROFILES[profile]['grid']
    result=np.zeros(dim*dim,dtype=bool); result[spots]=bits
    return result.reshape(dim,dim),mark
def decode_grid(pixels,profile):
    spots,whiten,mark,data,blocks=layout(profile)
    b=(np.asarray(pixels,dtype=np.uint8).ravel()[spots] ^ whiten)
    code=np.packbits(b).reshape(N,blocks).T
    nsym=geom(profile)[2]
    result=[]; fixed=0
    for block in code:
        msg,n=dec(block,nsym);result.append(msg);fixed+=n
    raw=b''.join(result)
    magic,ver,kind,size,crc,digest=HEADER.unpack_from(raw)
    if magic!=b'PDR1' or ver!=1 or size>capacity(profile):raise ValueError("bad PDR header; verify orientation, exposure and profile")
    payload=raw[HEADER.size:HEADER.size+size]
    if binascii.crc32(payload)&0xffffffff!=crc or hashlib.sha256(payload).digest()!=digest:raise ValueError("payload integrity check failed")
    return payload,kind,fixed

def render(pixels,mark,profile,path,scale=10):
    p=PROFILES[profile];dim=p['grid']; imdim=dim*scale
    im=Image.new("L",(imdim,imdim),64)
    draw=ImageDraw.Draw(im)
    PITCH,PIP,_,_=geom(profile)
    s=scale/PITCH; half=imdim/2;r=p['radius']*s
    draw.ellipse((half-r,half-r,half+r,half+r),fill=14)
    r=3.75*s;draw.ellipse((half-r,half-r,half+r,half+r),fill=64)
    h=round(PIP/PITCH*scale); off=(scale-h)//2
    for y,x in np.argwhere(pixels):
        l=int(x*scale+off);t=int(y*scale+off)
        draw.rectangle((l,t,l+h-1,t+h-1),fill=242)
    for y,x in np.argwhere(mark):
        l=int(x*scale);t=int(y*scale)
        draw.rectangle((l,t,l+scale-1,t+scale-1),fill=242)
    im.save(path)
    return im

def locate_markers(img):
    # Four large white connected components; larger NW mark sets orientation.
    lab,n=ndimage.label(img>max(125,np.percentile(img,99)*.7))
    sizes=np.bincount(lab.ravel());sizes[0]=0
    ids=np.argsort(sizes)[-4:][::-1]
    if len(ids)<4 or sizes[ids[-1]]<20:raise ValueError("four fiducials not found; supply --corners")
    # largest distinct mark first, then clockwise around the four-marker centroid.
    rc=np.array(ndimage.center_of_mass(np.ones_like(img,dtype=np.uint8),lab,ids))
    xy=rc[:,::-1]
    ctr=xy.mean(axis=0)
    ang=np.arctan2(xy[:,1]-ctr[1],xy[:,0]-ctr[0])
    order=np.argsort((ang-ang[0])%(2*np.pi))
    return xy[order]
def homography(from_xy,to_xy):
    A=[];b=[]
    for (x,y),(u,v) in zip(from_xy,to_xy):
        A += [[x,y,1,0,0,0,-x*u,-y*u],[0,0,0,x,y,1,-x*v,-y*v]]
        b += [u,v]
    return np.r_[np.linalg.solve(np.array(A),np.array(b)),1].reshape(3,3)
def read_photo(path,profile,corners=None):
    img=np.asarray(Image.open(path).convert('L'))
    if corners is None:corners=locate_markers(img)
    p=PROFILES[profile]; m=p['marker']
    H=homography(np.array([[-m,-m],[m,-m],[m,m],[-m,m]]),np.array(corners))
    PITCH,PIP,_,_=geom(profile);o=.055*PIP/.34     # the offsets shrink with the dot
    d=p['grid'];q=(np.arange(d)+.5-d/2)*PITCH
    X,Y=np.meshgrid(q,q)
    # Sample each raised pixel's center and four points slightly offset.
    samples=[]
    for dx,dy in [(0,0),(-o,0),(o,0),(0,-o),(0,o)]:
        a=X+dx;b=Y+dy
        w=H[2,0]*a+H[2,1]*b+H[2,2]
        u=(H[0,0]*a+H[0,1]*b+H[0,2])/w
        v=(H[1,0]*a+H[1,1]*b+H[1,2])/w
        samples.append(ndimage.map_coordinates(img.astype(np.float32),[v,u],order=1,mode='constant',cval=0))
    vals=np.median(samples,axis=0)
    # Use histogram classes only in data region; whitened bits are balanced.
    spots,*_=layout(profile)
    v=vals.ravel()[spots]
    dark,light=np.percentile(v,[15,85])
    if light-dark<30:raise ValueError("poor optical contrast")
    threshold=(dark+light)/2
    return decode_grid(vals>threshold,profile)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    sp=parser.add_subparsers(dest='cmd',required=True)
    d=sp.add_parser('decode');d.add_argument('image');d.add_argument('output');d.add_argument('--profile',choices=PROFILES,default='record');d.add_argument('--corners',nargs=8,type=float,metavar='XY')
    c=sp.add_parser('capacity');c.add_argument('--profile',choices=PROFILES,default='record')
    a=parser.parse_args()
    if a.cmd=='capacity':print(capacity(a.profile),'payload bytes')
    else:
        xy=np.array(a.corners).reshape(4,2) if a.corners else None
        payload,kind,fixed=read_photo(a.image,a.profile,xy)
        Path(a.output).write_bytes(payload)
        print(f"Recovered {len(payload)} bytes, type={kind}, corrected {fixed} RS symbols, SHA-256={hashlib.sha256(payload).hexdigest()}")
if __name__=='__main__':main()
