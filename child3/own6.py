# Lesson 6 (user, 2 Jan: "نعم نكمل"). 18-31 March becomes study like every exam before it; his confidence is calibrated on his own trades of the three exams; and the trades opened for him (taken and refused, winners and losers) become a part of his memory:
# he keeps what they had in common as one more thing he knows, and how much it counts is what it was worth on exams it was not learnt from. Then 1-14 April 2025, once, brain closed. Nobody tells him which sign matters.
# python own6.py <real|mixed> <seed> <exam from:to>
from own5 import *
import own3,own5
from books import DT
def eyes(Q,S,N): return np.concatenate([LZ[Q],2*S.astype('f4'),DT[N]],-1)
def inday(y,k):
    y=y.copy()
    for u in np.unique(k): y[k==u]-=y[k==u].mean(0)
    return y
def common(X,y,k,L=3.):   # what winners and losers of the same day had in common, all signs together
    A=inday(X,k);b=inday(np.clip(y,-60,80),k);sd=A.std(0)+.1;A/=sd;b/=b.std()+1e-6;w=np.linalg.solve(A.T@A/len(b)+L*np.eye(A.shape[1]),A.T@b/len(b));return (w/sd/((A@w).std()+1e-6)).astype('f4')
def opened(path):   # the lesson, and its weight beside his own word: always judged on the exam that was left out
    z=np.load(path);X=eyes(z['Q'],z['S'],z['N']);d=z['d'].astype(str);t=z['took']>0;y=np.where(t,z['usd'],z['hold']).astype('f4');k=np.array([a+('t' if b else 'r') for a,b in zip(d,t)]);e=np.digitize(np.array([int(x.replace('-','')) for x in d]),[20250304,20250318]);S=np.zeros(len(X))
    for q in range(3): S[e==q]=X[e==q]@common(X[e!=q],y[e!=q],k[e!=q])
    dt_=d[t];S=inday(S[t],dt_);own=inday(lg(z['said'][t].astype(float)),dt_);w=(y[t]>0).astype(float);base=w.astype(float)
    for u in np.unique(dt_): q=w[dt_==u].mean();base[dt_==u]=lg(q)
    A=np.stack([own,S],1);z0=np.array([1.,0]);P=np.diag([4.,4.]);th=z0.copy();dv=len(np.unique(d))*12./len(w)   # a day is one experience, not a hundred; trades are compared inside their own day
    for _ in range(40): p=1/(1+np.exp(-base-A@th));th=th-np.linalg.solve((A*(dv*p*(1-p))[:,None]).T@A+P,A.T@(dv*(p-w))+P@(th-z0))
    yy=inday(np.clip(y[t],-60,80),dt_);v=yy.var();u=np.linalg.solve(dv*A.T@A/v+np.diag([1/100.,1/100.]),dv*A.T@yy/v);return dict(w=common(X,y,k),sure=float(max(th[1],0)),usd=float(max(u[1],0)),n=[int(t.sum()),int((~t).sum())])
def look(a):   # the lesson read over a whole day
    d,mix,W=a;D=day3(d,mix,True);nt=int(D.qi.max())+1;o=np.empty((D.n,nt),'f4')
    for i in range(0,D.n,60): q=slice(i,i+60);S=np.unpackbits(np.asarray(D.S[q,:nt]),2)[:,:,:len(SN)];o[q]=eyes(np.asarray(D.Q[q,:nt]),S,np.asarray(D.N[q,:nt]))@W
    o=o[:,D.qi];c=o.mean(0);np.save(f'{ST}/{d}-opened.npy',o-np.cumsum(c)/np.arange(1,len(c)+1))   # against what the whole market showed this day until this minute, nothing later
def opinion6(s,D,H,new=True):
    V,C=own5._op(s,D,H,new);s._raw=(V,C);c=getattr(s,'cal',None);l=getattr(s,'les',None)
    if c is not None: V,C=(c[2]+c[3]*V).astype('f4'),1/(1+np.exp(-(c[0]+c[1]*lg(C))))
    if l is not None: x=np.clip(np.load(f'{ST}/{D.d}-opened.npy')[:,:V.shape[1]],-3,3);V,C=(V+l[1]*x).astype('f4'),1/(1+np.exp(-(lg(C)+l[0]*x)))
    return V,C
own3.opinion=opinion6
def exam6(a):
    x=exam(a);s,d,mix=a[:3];D=day3(d,mix,True);V,C=s._raw;ix={str(q):i for i,q in enumerate(D.sy)};x[1]['raw']=[(d,float(C[ix[t[0]],t[1]]),float(V[ix[t[0]],t[1]]),t[3]>0,t[3],t[0],t[1]) for t in x[1]['trades']];x[1]['word']=ability(D,x[3].astype('f4'));return x[0],x[1],x[3]
def unsay(z):   # what he said in the last exam before it was calibrated
    c=z.cal;o=[]
    for x in z.led:
        if c is not None and x[0]>='2025-03-18': x=(x[0],float(1/(1+np.exp(-(lg(x[1])-c[0])/c[1]))),(x[2]-c[2])/c[3])+tuple(x[3:])
        o.append(x)
    return o
def main(arm,seed,ex,n=6):
    t0=time.time();os.makedirs(ST,exist_ok=True);RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);BR=os.environ['BRAINS'];mix=seed if arm=='mixed' else None;r=np.random.default_rng(1000*n+seed+(50 if mix else 0));P=pickle.load(open(f'{BR}/own-L5b-{arm}{seed}-brains.pkl','rb'));B=P['B'];assert list(P['NM'])==NM
    for z in B: z.led=unsay(z);z.cal=None
    L=opened(f'{BR}/L5b-cases-{arm}{seed}.npz');print('opened trades',L['n'],'weight beside his word: chance',round(L['sure'],3),'dollars',round(L['usd'],2),round(time.time()-t0),'s',flush=True)
    sess=sorted(x[:-4] for x in os.listdir(books.BOOK) if x.endswith('.npz'));new=[x for x in sess if x>P['school'][1]];done_=[x for x in sess if x<=P['school'][1]];SY,DS,DF,DD=featm.ready();books.LRT=books.returns();prev=dict(zip(DS[1:],DS[:-1]));a,b=ex.split(':');xd=[x for x in DS[1:] if a<=x<=b];assert new and sess[-1]<xd[0];assert new[0]==P['until'],(new[0],P['until'])
    with Pool(max(1,NW-1)) as p: p.map(books.whole,[(d,prev[d],(SY,DF,DD)) for d in xd],chunksize=1)
    check=sess[4::5];SB=int(os.environ.get('BLOCK','10'));old=pickle.loads(pickle.dumps(B));print('lived',len(done_),done_[0],done_[-1],'| now studies',len(new),new[0],new[-1],'| exam',len(xd),xd[0],xd[-1],round(time.time()-t0),'s',flush=True);out=dict(arm=arm,seed=seed,lesson=n,school=[],opened={k:v for k,v in L.items() if k!='w'})
    o=np.argsort(-np.abs(L['w']));NN=NM+['set-up '+x for x in SN]+['alike: '+NM[j] for j in KX];out['opened']['signs']=[[NN[j],round(float(L['w'][j]),4)] for j in o[:40]]
    with Pool(NW) as p:
        R=dict(zip(sess,p.map(record,[(d,mix) for d in sess],chunksize=4)));REC=[np.mean([R[d] for d in done_[k:k+SB]],0) for k in range(0,len(done_),SB)];pv0=proven(np.array([x[0] for x in REC]));n0=len(REC)
        done=[x for x in check if x<new[0]];tests=[str(x) for x in r.choice(done,min(len(done),16),False)];study=[x for x in new if x not in check];past=[x for x in done_ if x not in check][-400:]
        z=p.map(block,[(b,new,study,past,tests,mix,pv0[0],n0) for b in B],chunksize=1);B=[x[0] for x in z];FO=[x[1].pop('found')[0] for x in z];out['school'].append(dict(d=[new[0],new[-1]],brothers=[x[1] for x in z]));REC.append(np.mean([R[d] for d in new],0));pv=proven(np.array([x[0] for x in REC]));lead=int(np.argmax(standing(B,150)));out['leader']=lead
        print('mended',sum(x[1]['mended'] for x in z),'of',len(B),[(x[1]['before'],x[1]['tries']) for x in z],round(time.time()-t0),'s',flush=True)
        for b in B: b.trust=trustof(b,pv[0],len(REC));read_notes(b,mix);b.cal=None;b.les=None;b._raw=None
        for b in old: b.trust=trustof(b,pv0[0],n0);read_notes(b,mix);b.les=None
        cp=lambda q:pickle.loads(pickle.dumps(q));sets=dict(full=cp(B),calibrated=cp(B),plain=B,unstudied=old)   # 'full' is the one that counts; the others only show what each part did
        for k,q in sets.items():
            for z,z0 in zip(q,old):
                z.cal=None if k=='plain' else calibrate(z0.led);start(z)
                if k=='full': z.les=(L['sure'],L['usd'])
        out['cal']=[z.cal for z in sets['full']];rec={k:[] for k in sets};led=[list(z.led) for z in old];cases=[];WH=[];N=len(B);p.map(look,[(d,mix,L['w']) for d in xd],chunksize=1)
        for d in xd:
            al=[(k,j) for k in sets for j in range(N)];z=p.map(exam6,[(sets[k][j],d,mix,True,k) for k,j in al],chunksize=1);D=day3(d,mix,True);ix={str(x):i for i,x in enumerate(D.sy)}
            for (k,j),x in zip(al,z): sets[k][j].th=x[0]
            for k in sets: q=[x[1] for (kk,_),x in zip(al,z) if kk==k];rec[k].append(dict(d=d,leader=lead,trades=q[lead]['trades'],brothers=[{u:v for u,v in x.items() if u not in('trades','raw')} for x in q]))
            zz=[x for (kk,_),x in zip(al,z) if kk=='full'];T={}
            for j,x in enumerate(zz):
                led[j]+=x[1]['raw']
                for t in x[1]['trades']: T.setdefault((ix[t[0]],t[1]),[]).append((j,t[3],t[2],t[8]))
            V=zz[lead][2].astype('f4');got={i for i,_ in T};no=np.array([i for i in range(D.n) if i not in got]);no=np.sort(r.permutation(no)[:400]);bm=V[no][:,:D.M-10].argmax(1);hold=1000*(D.o[:,-1:]/D.o[:,:-1]-1)-D.cost
            i=np.r_[np.array([k[0] for k in T],int),no];m=np.r_[np.array([k[1] for k in T],int),bm];c=len(T);v=list(T.values());S=np.unpackbits(D.S[i,D.qi[m]],1)[:,:len(SN)];nn=np.full(len(no),np.nan)
            cases.append(dict(Q=np.asarray(D.Q[i,D.qi[m]]),S=S,N=np.asarray(D.N[i,D.qi[m]]),d=np.full(len(i),d),sy=D.sy[i],m=m,took=np.r_[[len(q) for q in v],np.zeros(len(no),int)].astype(int),lead=np.r_[[any(x[0]==lead for x in q) for q in v],np.zeros(len(no))].astype(bool),leadusd=np.r_[[next((x[1] for x in q if x[0]==lead),np.nan) for q in v],nn],usd=np.r_[[np.mean([x[1] for x in q]) for q in v],nn],said=np.r_[[np.mean([x[3] for x in q]) for q in v],nn],hold=hold[i,m],cost=D.cost[i,m],adr=D.adr[i],day=(D.o[i,m]/D.o[i,0]-1),mk=np.nanmedian(D.o[:,m]/D.o[:,:1]-1,0),after=np.nanmedian(D.o[:,-1:]/D.o[:,m]-1,0)))
            f=lambda k:(rec[k][-1]['brothers'][lead]['n'],rec[k][-1]['brothers'][lead]['won'],round(rec[k][-1]['brothers'][lead]['total']),'family',round(sum(x['total'] for x in rec[k][-1]['brothers'])),'tells',round(np.mean([x['word']['any'] for x in rec[k][-1]['brothers']]),1));print('EXAM',d,{k:f(k) for k in sets},round(time.time()-t0),'s',flush=True)
            out['exam']=rec;json.dump(out,open(f'{RES}/own-L6-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x));C3.clear()
            for x in os.listdir(ST):
                if x.startswith(d): os.remove(f'{ST}/{x}')
    for j,b in enumerate(sets['full']): b.bank=None;b._raw=None;b.led=led[j]
    pickle.dump(dict(B=sets['full'],E=books.E,NM=NM,SN=SN,until=xd[0],school=[sess[0],sess[-1]]),open(f'{RES}/own-L6-{arm}{seed}-brains.pkl','wb'));np.savez_compressed(f'{RES}/L6-cases-{arm}{seed}.npz',**{k:np.concatenate([c[k] for c in cases]) for k in cases[0]})
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),sys.argv[3])
