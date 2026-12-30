"""主人公の hero.glb に、Quaternius の Universal Animation Library 2（無料版・CC0）の動きを足す。

    python3 tools/hero-clips/add_clips.py UAL2_Standard.glb

assets/hero.glb と assets/heroGlbData.js を書き換える（同じ名前の動きは入れ替えるので、何度実行してもよい）。
主人公のモデルを作り直したときも、最後にもう一度これを実行する。
"""
import base64
import json
import os
import struct
import sys

import numpy as np
def q2m(q):
    x,y,z,w=np.array(q)/np.linalg.norm(q); return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
def m2q(m):
    K=np.array([[m[0,0]-m[1,1]-m[2,2],0,0,0],[m[0,1]+m[1,0],m[1,1]-m[0,0]-m[2,2],0,0],[m[0,2]+m[2,0],m[1,2]+m[2,1],m[2,2]-m[0,0]-m[1,1],0],[m[2,1]-m[1,2],m[0,2]-m[2,0],m[1,0]-m[0,1],m[0,0]+m[1,1]+m[2,2]]])/3
    w,v=np.linalg.eigh(K); return v[:,-1]
def orth(m):
    u,_,v=np.linalg.svd(m); return u@v
class G:
    def __init__(s,p):
        b=open(p,'rb').read(); n=struct.unpack('<I',b[12:16])[0]; s.j=json.loads(b[20:20+n]); s.bin=b[28+n:]
        N=s.j['nodes']; s.N=N; s.par={c:i for i,x in enumerate(N) for c in x.get('children',[])}; s.id={x['name']:i for i,x in enumerate(N)}
        s.trs={i:(np.array(x.get('translation',[0,0,0]),float),np.array(x.get('rotation',[0,0,0,1]),float),np.array(x.get('scale',[1,1,1]),float)) for i,x in enumerate(N)}
    def acc(s,i):
        a=s.j['accessors'][i]; v=s.j['bufferViews'][a['bufferView']]; c={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]
        assert a['componentType']==5126 and v.get('byteStride',4*c)==4*c
        return np.frombuffer(s.bin,'<f4',a['count']*c,v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,c)
    def world(s,trs):
        W={}
        def g(i):
            if i not in W:
                t,q,sc=trs[i]; m=np.eye(4); m[:3,:3]=q2m(q)*sc; m[:3,3]=t; W[i]=g(s.par[i])@m if i in s.par else m
            return W[i]
        for i in range(len(s.N)): g(i)
        return W
    def pose(s,anim,t):
        trs=dict(s.trs)
        for c in anim['channels']:
            sm=anim['samplers'][c['sampler']]; T=s.acc(sm['input'])[:,0]; V=s.acc(sm['output'])
            if sm.get('interpolation')=='CUBICSPLINE': V=V.reshape(-1,3,V.shape[1])[:,1]
            k=min(max(np.searchsorted(T,t,'right')-1,0),len(T)-1); k2=min(k+1,len(T)-1); u=0 if k2==k else min(1,max(0,(t-T[k])/(T[k2]-T[k])))
            a,b=V[k],V[k2]; p=c['target']['path']
            if p=='rotation' and a@b<0: b=-b
            v=a*(1-u)+b*u; i=c['target']['node']; o=list(trs[i]); o[{'translation':0,'rotation':1,'scale':2}[p]]=v; trs[i]=tuple(o)
        return s.world(trs)
ROOT=os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
HERO=os.path.join(ROOT,'assets/hero.glb')
S,H=G(sys.argv[1]),G(HERO)
MAP={'hips':'pelvis','spine':'spine_01','chest':'spine_02','upper_chest':'spine_03','neck':'neck_01','head':'Head'}
for a,b in(('L','l'),('R','r')):
    for h,u in(('shoulder','clavicle'),('upper_arm','upperarm'),('forearm','lowerarm'),('hand','hand'),('thigh','thigh'),('shin','calf'),('foot','foot'),('toe','ball')): MAP[f'{h}.{a}']=f'{u}_{b}'
SR,HR=S.world(S.trs),H.world(H.trs)
R=lambda W,g,n: orth(W[g.id[n]][:3,:3]); P=lambda W,g,n:W[g.id[n]][:3,3]
def mini(a,b):
    a=a/np.linalg.norm(a); b=b/np.linalg.norm(b); v=np.cross(a,b); c=a@b; K=np.array([[0,-v[2],v[1]],[v[2],0,-v[0]],[-v[1],v[0],0]]); return np.eye(3)+K+K@K/(1+c)
A={}
for h,u in MAP.items():
    A[h]=np.eye(3)
    side=h[-1]
    nxt={'upper_arm':('forearm','lowerarm'),'forearm':('hand','hand'),'thigh':('shin','calf'),'shin':('foot','foot')}.get(h[:-2])
    if nxt: A[h]=mini(P(HR,H,f'{nxt[0]}.{side}')-P(HR,H,h),P(SR,S,f'{nxt[1]}_{side.lower()}')-P(SR,S,u))
    if h[:-2]=='hand':
        s=1 if side=='L' else -1; A[h]=np.array([[0,-s,0],[s,0,0],[0,0,1.]])

def depth(h):
    i=H.id[h]; d=0
    while i in H.par: i=H.par[i]; d+=1
    return d
ORDER=sorted(MAP,key=depth)
# 剣は体ごと前へ進む動き。進む分は腰から取り除き、ゲームの側で主人公を動かす（heroWeapons.js の COMBOS の step と同じ道のり）。
# base = その振りの始まりまでに進んだ距離、go = その振りで前へ進むか
CLIPS={'sword_1':('Sword_Regular_A',0,True),'sword_2':('Sword_Regular_B',.829,False),'sword_3':('Sword_Regular_C',.829,True),
       'plant':('Farm_PlantSeed',None,False),'harvest':('Farm_Harvest',None,False)}
hipParent=np.linalg.inv(HR[H.par[H.id['hips']]])
doc,blob=H.j,bytearray(H.bin[:H.j['buffers'][0]['byteLength']])
def drop_old():
    """前に足した動きを外す（データは末尾にあるので切り詰める）"""
    global blob
    old=[a for a in doc['animations'] if a['name'] in CLIPS]
    if not old: return
    first=min([s['input'] for a in old for s in a['samplers']]+[s['output'] for a in old for s in a['samplers']])
    view=doc['accessors'][first]['bufferView']
    blob=blob[:doc['bufferViews'][view]['byteOffset']]
    doc['accessors']=doc['accessors'][:first]; doc['bufferViews']=doc['bufferViews'][:view]
    doc['animations']=[a for a in doc['animations'] if a['name'] not in CLIPS]
def add(arr,kind):
    while len(blob)%4: blob.append(0)
    a=np.asarray(arr,'<f4'); doc['bufferViews'].append({'buffer':0,'byteOffset':len(blob),'byteLength':a.nbytes}); blob.extend(a.tobytes())
    acc={'bufferView':len(doc['bufferViews'])-1,'componentType':5126,'count':len(a),'type':kind}
    if kind=='SCALAR': acc.update(min=[float(a.min())],max=[float(a.max())])
    doc['accessors'].append(acc); return len(doc['accessors'])-1
drop_old()
for name,(src,base,go) in CLIPS.items():
    an=next(a for a in S.j['animations'] if a['name']==src)
    n=int(max(S.acc(s['input'])[-1,0] for s in an['samplers'])*30+.5)+1
    rot={h:[] for h in ORDER}; pos=[]; path=[]
    for f in range(n):
        W=S.pose(an,f/30); hw={i:orth(HR[i][:3,:3]) for i in HR}
        for h in ORDER:
            i=H.id[h]; hw[i]=R(W,S,MAP[h])@R(SR,S,MAP[h]).T@A[h]@R(HR,H,h)
            q=m2q(hw[H.par[i]].T@hw[i])
            if rot[h] and rot[h][-1]@q<0: q=-q
            rot[h].append(q)
        p=P(HR,H,'hips')+P(W,S,'pelvis')-P(SR,S,'pelvis')
        if base is not None:
            path.append(max([p[2]]+path)); p[2]-=base+(path[-1]-path[0] if go else 0)
        pos.append((hipParent@np.append(p,1))[:3])
    t=add(np.arange(n)/30,'SCALAR'); samplers=[]; channels=[]
    for h in ORDER:
        samplers.append({'input':t,'output':add(rot[h],'VEC4'),'interpolation':'LINEAR'}); channels.append({'sampler':len(samplers)-1,'target':{'node':H.id[h],'path':'rotation'}})
    samplers.append({'input':t,'output':add(pos,'VEC3'),'interpolation':'LINEAR'}); channels.append({'sampler':len(samplers)-1,'target':{'node':H.id['hips'],'path':'translation'}})
    doc['animations'].append({'name':name,'samplers':samplers,'channels':channels})
    print(name,src,n,'前へ', [round(float(x-path[0]),3) for x in path] if go else 0)
doc['buffers'][0]['byteLength']=len(blob)
js=json.dumps(doc,ensure_ascii=False,separators=(',',':')).encode(); js+=b' '*(-len(js)%4)
while len(blob)%4: blob.append(0)
glb=struct.pack('<III',0x46546C67,2,28+len(js)+len(blob))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(blob),0x004E4942)+bytes(blob)
open(HERO,'wb').write(glb)
DATA=os.path.join(ROOT,'assets/heroGlbData.js'); old=open(DATA,encoding='utf8').read()
a=old.index('base64,')+7; b=min(i for i in (old.find(c,a) for c in '"\'`') if i>0)
open(DATA,'w',encoding='utf8').write(old[:a]+base64.b64encode(glb).decode()+old[b:])
