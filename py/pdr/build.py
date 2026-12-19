#!/usr/bin/env python3
"""Build PDR-1 printable single-body meshes. Requires numpy, scipy, Pillow."""
import argparse, json, math, os, struct, zipfile
from pathlib import Path
import numpy as np
from pdr import *

def mesh(pixels,mark,profile):
    p=PROFILES[profile]; n=p['grid']
    PITCH,PIP,_,_=geom(profile)      # the HD profiles have a finer grid and a smaller dot
    coord=(np.arange(n+1)-n/2)*PITCH
    x,y=np.meshgrid(coord,coord)
    base=np.c_[x.ravel(),-y.ravel(),np.full(x.size,BASE)]
    V=[base]; size=len(base)
    F=[]
    def addv(v):
        nonlocal size
        v=np.asarray(v,dtype=np.float64).reshape(-1,3).copy()
        ids=np.arange(size,size+len(v),dtype=np.int64);size+=len(v);V.append(v)
        return ids
    def addf(f):F.append(np.asarray(f,dtype=np.int64).reshape(-1,3))
    def quad(a,b,c,d):
        addf(np.c_[a,b,c]);addf(np.c_[a,c,d])
    def corners(ys,xs):
        nw=ys*(n+1)+xs
        return np.c_[nw,nw+n+1,nw+n+2,nw+1] # positive-z winding
    qs=(np.arange(n)+.5-n/2)*PITCH
    X,Y=np.meshgrid(qs,qs); rr=X*X+Y*Y
    mask=(rr<=p['edge']**2)&(rr>=5.2**2)
    assert np.all(mask[pixels|mark]) and not np.any(pixels&mark)
    # All data cells with bit=1 have isolated raised square pips. Zero cells
    # remain flat. Each pip shares its land boundary, making a single mesh.
    y0,x0=np.where(mask&~(pixels|mark))
    c=corners(y0,x0);quad(c[:,0],c[:,1],c[:,2],c[:,3])
    yp,xp=np.where(pixels)
    c=corners(yp,xp)
    cx=qs[xp];cy=-qs[yp]; h=PIP/2
    dz=np.array([[-h,h],[-h,-h],[h,-h],[h,h]])
    vals=np.empty((len(cx),4,3));vals[:,:,0]=cx[:,None]+dz[:,0];vals[:,:,1]=cy[:,None]+dz[:,1];vals[:,:,2]=BASE
    lo=addv(vals).reshape(-1,4)
    vals[:,:,2]=BASE+HEIGHT
    hi=addv(vals).reshape(-1,4)
    for i in range(4):
        j=(i+1)%4
        quad(c[:,i],c[:,j],lo[:,j],lo[:,i])
        quad(lo[:,i],lo[:,j],hi[:,j],hi[:,i])
    quad(hi[:,0],hi[:,1],hi[:,2],hi[:,3])
    # Continuous solid square fiducials, not arrays of isolated pips.
    ym,xm=np.where(mark);cm=corners(ym,xm)
    uniq,inv=np.unique(cm,return_inverse=True)
    raised=base[uniq].copy();raised[:,2]+=HEIGHT
    high=addv(raised)
    hc=high[inv.reshape(cm.shape)]
    quad(hc[:,0],hc[:,1],hc[:,2],hc[:,3])
    # Adjacent mask in direction of CCW cell edges (left/bottom/right/top).
    def neigh(mask):
        padded=np.pad(mask,1)
        return [padded[1:-1,:-2],padded[2:,1:-1],padded[1:-1,2:],padded[:-2,1:-1]]
    for i,nb in enumerate(neigh(mark)):
        edge=~nb[ym,xm];j=(i+1)%4
        quad(cm[edge,i],cm[edge,j],hc[edge,j],hc[edge,i])
    # Entire raster annulus top boundary; smooth rim and precise spindle hole.
    sides=[]
    for i,nb in enumerate(neigh(mask)):
        ys,xs=np.where(mask&~nb);cc=corners(ys,xs)
        sides.extend(zip(cc[:,i],cc[:,(i+1)%4]))
    mp=dict(sides);assert len(mp)==len(sides) and len(set(mp.values()))==len(mp)
    loops=[]
    while mp:
        st=next(iter(mp));cur=st;loop=[]
        while True:
            loop.append(cur);cur=mp.pop(cur)
            if cur==st:break
        loops.append(np.array(loop))
    assert len(loops)==2
    loops.sort(key=lambda a:len(a),reverse=True)
    rings=[]
    for loop,r in zip(loops,[p['radius'],3.75]):
        proj=base[loop].copy()
        proj[:,:2]*=(r/np.linalg.norm(proj[:,:2],axis=1))[:,None]
        a=addv(proj)
        quad(loop,a,np.roll(a,-1),np.roll(loop,-1))
        bot=proj.copy();bot[:,2]=0
        b=addv(bot)
        quad(a,b,np.roll(b,-1),np.roll(a,-1))
        angles=np.mod(np.arctan2(bot[:,1],bot[:,0]),2*np.pi)
        order=np.argsort(angles)
        assert abs(angles[order[0]])<1e-12
        rings.append((b[order],angles[order]))
    # Zipper triangulate bottom annulus, outward normal negative Z.
    (A,aa),(B,bb)=rings
    ia=ib=0;bf=[]
    while ia<len(A) or ib<len(B):
        a1=A[ia%len(A)]; b1=B[ib%len(B)]
        na=aa[ia+1] if ia+1<len(A) else (2*np.pi if ia<len(A) else np.inf)
        nb=bb[ib+1] if ib+1<len(B) else (2*np.pi if ib<len(B) else np.inf)
        if na<=nb:
            bf.append((a1,b1,A[(ia+1)%len(A)]));ia+=1
        else:
            bf.append((a1,b1,B[(ib+1)%len(B)]));ib+=1
    addf(bf)
    v=np.concatenate(V);f=np.concatenate(F)
    # Drop unused grid vertices; verify indexed mesh is closed and oriented.
    used=np.unique(f);rev=np.full(len(v),-1,dtype=np.int64);rev[used]=np.arange(len(used))
    v=v[used];f=rev[f]
    edges=np.concatenate([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]])
    code=np.minimum(edges[:,0],edges[:,1])*len(v)+np.maximum(edges[:,0],edges[:,1])
    idx=np.argsort(code);val=code[idx]
    assert np.all(val[::2]==val[1::2]),"open mesh"
    assert np.all(val[2::2]>val[1:-1:2]),"nonmanifold mesh"
    assert np.all(edges[idx[::2]]==edges[idx[1::2]][:,::-1]),"bad winding"
    del edges,code,idx,val
    area=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]])
    bad=np.where(np.linalg.norm(area,axis=1)<=1e-10)[0]
    if len(bad):print("BAD",len(bad),bad[:10],v[f[bad[:4]]],flush=True)
    assert len(bad)==0
    vol=np.einsum('ij,ij->i',v[f[:,0]],np.cross(v[f[:,1]],v[f[:,2]])).sum()/6
    assert vol>0
    print(f'{profile}: {len(v):,} verts {len(f):,} faces, {vol/1000:.2f} cc, {1.24*vol/1000:.1f}g PLA; closed geometry verified',flush=True)
    return v,f,vol

def write_3mf(path,v,f):
    # Simple standard 3MF with a single watertight mesh; color change in slicer.
    ns='http://schemas.microsoft.com/3dmanufacturing/core/2015/02'
    with zipfile.ZipFile(path,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        z.writestr('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr('_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        with z.open('3D/3dmodel.model','w',force_zip64=True) as m:
            m.write(f'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="{ns}"><resources><object id="1" type="model"><mesh><vertices>\n'.encode())
            for a in range(0,len(v),20000):
                m.write(''.join(f'<vertex x="{x:.5f}" y="{y:.5f}" z="{z:.5f}"/>\n' for x,y,z in v[a:a+20000]).encode())
            m.write(b'</vertices><triangles>\n')
            for a in range(0,len(f),20000):
                m.write(''.join(f'<triangle v1="{i}" v2="{j}" v3="{k}"/>\n' for i,j,k in f[a:a+20000]).encode())
            m.write(b'</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
def write_stl(path,v,f):
    tri=v[f];normal=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]);normal/=np.linalg.norm(normal,axis=1)[:,None]
    dtype=np.dtype([('normal','<f4',(3,)),('vertices','<f4',(3,3)),('attr','<u2')])
    rec=np.zeros(len(f),dtype=dtype);rec['normal']=normal;rec['vertices']=tri
    with open(path,'wb') as out:
        out.write(b'PDR-1 optical record (millimeters)'.ljust(80,b' '));out.write(struct.pack('<I',len(f)));rec.tofile(out)
    assert Path(path).stat().st_size==84+50*len(f)
def main():
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument('payload');a.add_argument('output');a.add_argument('--profile',default='record',choices=list(PROFILES));a.add_argument('--kind',default=1,type=int);a.add_argument('--preview')
    args=a.parse_args()
    payload=Path(args.payload).read_bytes()
    pixels,mark=encode(payload,args.kind,args.profile)
    recovered,kind,n=decode_grid(pixels,args.profile)
    assert recovered==payload and kind==args.kind and n==0
    # Test for random 0.5% bit errors on actual format.
    spots,*_=layout(args.profile); rng=np.random.default_rng(711)
    noisy=pixels.ravel().copy();errors=rng.choice(spots,int(.005*len(spots)),replace=False);noisy[errors]=~noisy[errors]
    decoded,_,corrected=decode_grid(noisy.reshape(pixels.shape),args.profile)
    assert decoded==payload
    print('0.5% scattered bit fault test: exact recovered payload, corrected',corrected,'RS symbols',flush=True)
    if args.preview:render(pixels,mark,args.profile,args.preview,scale=10)
    v,f,vol=mesh(pixels,mark,args.profile)
    if args.output.endswith('.3mf'):write_3mf(args.output,v,f)
    elif args.output.endswith('.stl'):write_stl(args.output,v,f)
    else:raise ValueError('output must end in .3mf or .stl')
    print('output:',args.output,Path(args.output).stat().st_size,flush=True)
if __name__=='__main__':main()
