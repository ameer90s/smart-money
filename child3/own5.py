# User, 2 Jan: give him the calibration and sit him AGAIN on the same exam (18-31 March 2025); then open for him the losing trades he took and the losing ones he refused, to look for what they have in common.
# Fair, because his brain never studied these days: it is closed, and the calibration comes only from his own trades in the two exams BEFORE them. The same brain with the same notebook sits twice, with and without it.
# python own5.py <real|mixed> <seed>
from own3 import *
import own3
EX=[(3,'2025-02-18','2025-03-03'),(4,'2025-03-04','2025-03-17'),(5,'2025-03-18','2025-03-31')]
lg=lambda p:np.log(np.clip(p,.01,.99)/(1-np.clip(p,.01,.99)))
def calibrate(tr):   # from his own purchases: what he said and what came. with no purchases his word stays as it is
    if len(tr)<30: return None
    p,v,w,y=[np.array([x[k] for x in tr],float) for k in(1,2,3,4)];X=np.stack([np.ones(len(p)),lg(p)],1);z=np.array([0,1.]);L=np.diag([1/.6**2,1/.5**2]);th=z.copy()
    for _ in range(30): q=1/(1+np.exp(-X@th));th=th-np.linalg.solve((X*(q*(1-q))[:,None]).T@X+L,X.T@(q-w)+L@(th-z))
    X=np.stack([np.ones(len(v)),np.clip(v,-60,60)],1);s2=max(np.clip(y,-90,120).var(),100.);A=X.T@X/s2+np.diag([1/4.**2,1/.5**2]);ab=np.linalg.solve(A,X.T@np.clip(y,-90,120)/s2+np.diag([1/4.**2,1/.5**2])@z);return [float(th[0]),float(max(th[1],.05)),float(ab[0]),float(max(ab[1],.05)),len(tr)]
_op=own3.opinion
def opinion5(s,D,H,new=True):
    V,C=_op(s,D,H,new);c=getattr(s,'cal',None)
    return (V,C) if c is None else ((c[2]+c[3]*V).astype('f4'),1/(1+np.exp(-(c[0]+c[1]*lg(C)))))
own3.opinion=opinion5
def start(b):   # the bar for a practice trade as it stood before the exam, from the last days of his study
    a=np.sort(np.concatenate(b.mxs))[::-1];b.th=float(a[min(int(len(a)*6/1065),len(a)-1)]);c=getattr(b,'cal',None)
    if c is not None: b.th=c[2]+c[3]*b.th
def why(a):   # what in his own head spoke for each of these purchases
    b,d,mix,i,m=a;D=day3(d,mix,True);o=[]
    for k in range(0,len(i),400):
        c=b.forward(b.gather(D,i[k:k+400],m[k:k+400]),True);q,z,f,n=b.back(c,np.ones(len(c[0]),'f4'),True);nf=b.g['nf'];o.append(np.c_[q,z,np.stack([f[:,3*nf*w:3*nf*(w+1)].sum(1) for w in range(3)],1),n]*25)
    return np.concatenate(o).astype('f4')
def main(arm,seed):
    t0=time.time();os.makedirs(ST,exist_ok=True);RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);BR=os.environ['BRAINS'];mix=seed if arm=='mixed' else None;SY,DS,DF,DD=featm.ready();books.LRT=books.returns();prev=dict(zip(DS[1:],DS[:-1]));out=dict(arm=arm,seed=seed,exams=[]);led=None;cases=[];WH=[];r=np.random.default_rng(7000+seed)
    exs=[tuple(x.split(':')) for x in os.environ['EXS'].split(',')] if os.environ.get('EXS') else EX
    with Pool(NW) as p:
        for e,(l,a,b) in enumerate(exs):
            last=e==len(exs)-1;B=pickle.load(open(f'{BR}/own-L{l}-{arm}{seed}-brains.pkl','rb'))['B'];J=json.load(open(f'{BR}/own-L{l}-{arm}{seed}.json'));lead=J['leader'];led=led or [[] for _ in B];ds=[x for x in DS[1:] if a<=x<=b];p.map(books.whole,[(d,prev[d],(SY,DF,DD)) for d in ds],chunksize=1)
            for z in B: z.cal=None;read_notes(z,mix);start(z)
            sets=dict(plain=B)
            if last:
                K=pickle.loads(pickle.dumps(B))
                for z,t in zip(K,led): z.cal=calibrate(t);start(z)
                sets['calibrated']=K;out['cal']=[z.cal for z in K]
            rec={k:[] for k in sets}
            for d in ds:
                al=[(k,j) for k in sets for j in range(len(B))];z=p.map(exam,[(sets[k][j],d,mix,True,k) for k,j in al],chunksize=1);D=day3(d,mix,True);ix={str(x):i for i,x in enumerate(D.sy)}
                for (k,j),x in zip(al,z): sets[k][j].th=x[0]
                for k in sets:
                    q=[x[1] for (kk,_),x in zip(al,z) if kk==k];rec[k].append(dict(d=d,leader=lead,trades=q[lead]['trades'],brothers=[{u:v for u,v in x.items() if u!='trades'} for x in q]))
                if last: new5=[[] for _ in B] if d==ds[0] else new5
                for j in range(len(B)): (new5 if last else led)[j].extend([(d,t[8],t[4],t[3]>0,t[3]) for t in z[j][1]['trades']])
                # the purchases of the whole family, and for each stock he left the moment he liked it most
                use='calibrated' if last else 'plain';zz=[x for (kk,_),x in zip(al,z) if kk==use];T={}
                for j,x in enumerate(zz):
                    for t in x[1]['trades']: T.setdefault((ix[t[0]],t[1]),[]).append((j,t[3],t[2],t[8]))
                V=zz[lead][3].astype('f4');got={i for i,_ in T};no=np.array([i for i in range(D.n) if i not in got]);no=np.sort(r.permutation(no)[:400]);bm=V[no][:,:D.M-10].argmax(1);hold=1000*(D.o[:,-1:]/D.o[:,:-1]-1)-D.cost
                i=np.r_[np.array([k[0] for k in T],int),no];m=np.r_[np.array([k[1] for k in T],int),bm];n=len(T);S=np.unpackbits(D.S[i,D.qi[m]],1)[:,:len(SN)];cases.append(dict(Q=np.asarray(D.Q[i,D.qi[m]]),S=S,N=np.asarray(D.N[i,D.qi[m]]),d=np.full(len(i),d),sy=D.sy[i],m=m,took=np.r_[np.array([len(v) for v in T.values()],int),np.zeros(len(no),int)],lead=np.r_[np.array([any(q[0]==lead for q in v) for v in T.values()],bool),np.zeros(len(no),bool)],usd=np.r_[np.array([np.mean([q[1] for q in v]) for v in T.values()],float),np.full(len(no),np.nan)],said=np.r_[np.array([np.mean([q[3] for q in v]) for v in T.values()],float),np.full(len(no),np.nan)],hold=hold[i,m],cost=D.cost[i,m],adr=D.adr[i],day=(D.o[i,m]/D.o[i,0]-1),mk=np.nanmedian(D.o[:,m]/D.o[:,:1]-1,0),after=np.nanmedian(D.o[:,-1:]/D.o[:,m]-1,0)))
                c=min(n,600);wh=p.map(why,[(b_,d,mix,i[:c],m[:c]) for b_ in B],chunksize=1);WH.append(np.mean(wh,0).astype('f2'))
                f=lambda q:(sum(x['n'] for x in q),round(sum(x['total'] for x in q)));print(l,d,{k:(rec[k][-1]['brothers'][lead]['n'],rec[k][-1]['brothers'][lead]['won'],round(rec[k][-1]['brothers'][lead]['total']),'family',f(rec[k][-1]['brothers'])) for k in sets},'opened',len(i),round(time.time()-t0),'s',flush=True)
                C3.clear()
                for x in os.listdir(ST):
                    if x.startswith(d): os.remove(f'{ST}/{x}')
            out['exams'].append(dict(lesson=l,**rec));json.dump(out,open(f'{RES}/own-L5b-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
            if last:
                for j,z in enumerate(K): z.bank=None;z.led=led[j]+new5[j]   # what he carries to the next lesson holds these two weeks too
                pickle.dump(dict(B=K,E=books.E,NM=NM,SN=SN,until=exs[-1][1],school=pickle.load(open(f'{BR}/own-L{l}-{arm}{seed}-brains.pkl','rb'))['school']),open(f'{RES}/own-L5b-{arm}{seed}-brains.pkl','wb'))
    np.savez_compressed(f'{RES}/L5b-cases-{arm}{seed}.npz',**{k:np.concatenate([c[k] for c in cases]) for k in cases[0]},why=np.concatenate(WH),whyday=np.concatenate([np.full(len(w),c['d'][0]) for w,c in zip(WH,cases)]))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]))
