# The child without limits, month by month: studies a month, is examined on the next one he has never seen with his brain closed, is measured, then studies his own mistakes in it, and so on. The same brain all the way.
import numpy as np,pandas as pd,pickle,os,sys,json,time,gzip,hashlib
from joblib import Parallel,delayed
from brain import Net,LZ,C5,LVL
import featm
NEX=len(featm.EX);EXN=featm.EXN;QS=[.5,.8,.9,.95,.98,.99,.995,.998,.999,.9995]
class Links:
    def __init__(s,n): s.n=n;s.N=np.zeros((n,n),'f4');s.a=[np.zeros((n,n),'f4') for _ in range(2)];s.q=[np.zeros((n,n),'f4') for _ in range(2)];s.mu=[0.,0.];s.k=0.
    def see(s,O,Y,dec=.999):
        k=s.k+len(O);s.N*=dec;s.N+=O.T@O
        for z in range(2): s.mu[z]=(s.mu[z]*s.k+Y[:,z].sum())/k;w=O.T@(O*(Y[:,z]-s.mu[z])[:,None]).astype('f4');s.a[z]*=dec;s.q[z]*=dec;s.a[z]+=w;w*=w;s.q[z]+=w
        s.k=.999*k
    def t(s,z): return s.a[z]/np.sqrt(s.q[z]+1e4)
def onehot(Q): n,F=Q.shape;c=C5[Q];O=np.zeros((n,F*5),'f4');i,j=np.nonzero(c>=0);O[i,j*5+c[i,j]]=1;return O
class Child:
    NC=3000;NL=1000;MAX=5
    def __init__(c,F,S,NM,SN,seed,memory=True,K=3):
        c.F,c.S,c.NM,c.SN,c.memory=F,S,NM,SN,memory;c.F5=F*5;c.dim=F+S+(c.NC+c.NL+3 if memory else 0);c.nets=[Net([c.dim,192,64,NEX*2],seed*10+i) for i in range(K)];c.A=Links(c.F5) if memory else None;c.LN=np.zeros((c.NC,c.NC),'f4');c.La=c.LN.copy();c.Lq=c.LN.copy();c.lit=np.full((c.NC,c.MAX),-1);c.say=np.zeros(c.NC);c.born=np.zeros(c.NC,int);c.state=np.zeros(c.NC,int);c.src=np.zeros(c.NC,int);c.live=np.zeros((c.NC,4));c.rec=np.zeros((c.NC,3));c.L2=np.full((c.NL,2),-1);c.nb={};c.day=0;c.dec=[];c.hash='start';c.fallen={};c.EMB=[];c.EY=[];c.OOS=[];c.policy=None;c.hist=[];c.r=np.random.default_rng(seed)
    def act(c,Q):
        L=C5[Q].astype('i1');Z=np.zeros((len(Q),c.NC),'f4')
        for z in np.flatnonzero(c.state>0):
            m=None
            for x in c.lit[z]:
                if x<0: break
                q=L[:,x//5]==x%5;m=q if m is None else m&q
            Z[:,z]=m
        return Z
    def inp(c,Q,S,mem,Z=None):
        X=np.zeros((len(Q),c.dim),'f4');X[:,:c.F]=LZ[Q];X[:,c.F:c.F+c.S]=S*2.
        if c.memory:
            Z=c.act(Q) if Z is None else Z;g=c.F+c.S;X[:,g:g+c.NC]=Z*(c.state==2)*1.5;k=np.flatnonzero(c.L2[:,0]>=0)
            if len(k): X[:,g+c.NC+k]=Z[:,c.L2[k,0]]*Z[:,c.L2[k,1]]*1.5
            X[:,-3:]=mem
        return X
    def reset(c,sl):
        for N in c.nets: N.W[0][sl]=0;N.m[0][0][sl]=0;N.m[0][1][sl]=0
    def recall(c,X):
        if not c.memory or len(c.EY)<100: return np.zeros((len(X),3),'f4')
        N=c.nets[0];h=N.f(X,True)[1];G=N.f(np.array(c.EMB[-4000:],'f4'),True)[1];h=h/(np.linalg.norm(h,axis=1,keepdims=True)+1e-6);G=G/(np.linalg.norm(G,axis=1,keepdims=True)+1e-6);y=np.array(c.EY[-4000:],'f4');C=h@G.T;k=np.argpartition(-C,25,1)[:,:25];v=y[k];return np.c_[np.clip(v.mean(1)/15,-3,3),(v>0).mean(1)*2-1,np.take_along_axis(C,k,1).mean(1)].astype('f4')
    def think(c,X): o=sum(N.f(X) for N in c.nets)/len(c.nets);return o[:,:NEX]*25,1/(1+np.exp(-np.clip(o[:,NEX:],-20,20)))
    def why(c,x,w):
        g=np.zeros(c.dim)
        for N in c.nets: a=N.f(x[None],True);q=N.W[2][:,w]*(a[2][0]>0);q=(N.W[1]@q)*(a[1][0]>0);g+=(N.W[0]@q)*x*25/len(c.nets)
        return g
    def name(c,z): return f'{c.NM[z//5]} = {LVL[z%5]}'
    def nname(c,z): return [c.name(k) for k in c.lit[z] if k>=0]
    def iname(c,z):
        g=c.F+c.S
        if z<c.F: return c.NM[z]
        if z<g: return 'set-up '+c.SN[z-c.F]
        if z<g+c.NC: return 'RULE '+' & '.join(c.nname(z-g))
        if z<g+c.NC+c.NL: return 'RULES JOINED '+' & '.join(k for q in c.L2[z-g-c.NC] if q>=0 for k in c.nname(q))
        return ['memory: dollars of the most similar past picks','memory: how many of them won','memory: how similar'][z-c.dim+3]
    def add(c,lits,say,src):
        k=np.flatnonzero(c.state==0)
        if not len(k): return False
        z=k[0];c.lit[z]=-1;c.lit[z,:len(lits)]=sorted(lits);c.say[z]=say;c.born[z]=c.day;c.state[z]=1;c.src[z]=src;c.live[z]=0;c.rec[z]=0;return True
    def drop(c,z,why):
        k=why+(' (rule)' if c.state[z]==2 else '');c.fallen[k]=c.fallen.get(k,0)+1;c.state[z]=0;c.lit[z]=-1
        for M in(c.LN,c.La,c.Lq): M[z]=0;M[:,z]=0
        c.reset(c.F+c.S+np.array([z]));k=np.flatnonzero((c.L2==z).any(1));c.L2[k]=-1;c.reset(c.F+c.S+c.NC+k) if len(k) else 0
    def judge(c,Z,y):   # only days after the note was written
        r=(y-c.A.mu[0]).astype('f4');n=Z.sum(0);s=Z.T@r;k=c.state>0;c.live[k,0]+=n[k];c.live[k,1]+=s[k];c.live[k,2]+=s[k]**2;c.live[k,3]+=n[k]>0;c.rec*=.97;c.rec[k,0]+=n[k];c.rec[k,1]+=s[k];c.rec[k,2]+=s[k]**2;c.LN+=Z.T@Z;w=Z.T@(Z*r[:,None]);c.La+=w;c.Lq+=w*w;t=c.live[:,1]/np.sqrt(c.live[:,2]+1e3)*c.say;tr=c.rec[:,1]/np.sqrt(c.rec[:,2]+1e3)*c.say
        for z in np.flatnonzero(k):
            if c.state[z]==1 and c.live[z,0]>=100 and c.live[z,3]>=15:
                if t[z]>=2: c.state[z]=2
                elif t[z]<0 or c.live[z,3]>=100: c.drop(z,'did not hold after it was written')
            elif c.state[z]==2 and tr[z]<-1: c.drop(z,'stopped working')
            elif c.state[z]==1 and c.day-c.born[z]>120: c.drop(z,'too rare')
    def grow(c,Q,y,d):   # after a month: links of two, then a third, fourth and fifth condition while the evidence grows; and what its own losers had in common
        taken={tuple(k for k in x if k>=0) for x in c.lit[c.state>0]};c2=[];res=y-c.A.mu[0]
        for z in range(2): T=np.triu(c.A.t(z));T[c.A.N<150]=0;v=abs(T).ravel();k=np.argpartition(-v,30000)[:30000];k=k[np.argsort(-v[k])];c2.append([((int(i//c.F5),int(i%c.F5)),float(T.ravel()[i])) for i in k])
        use={};pick=[]
        for (x,y2),t in [q for p in zip(*c2) for q in p]:
            if len(pick)>=1200: break
            f1,f2=x//5,y2//5
            if (f1==f2 and x!=y2) or abs(t)<3 or use.get(f1,0)>=15 or use.get(f2,0)>=15: continue
            l=(x,) if x==y2 else (x,y2)
            if l in taken: continue
            use[f1]=use.get(f1,0)+1;use[f2]=use.get(f2,0)+1;pick.append((l,t,0));taken.add(l)
        pk=c.dec;base=np.mean([q['got']<=0 for q in pk]) if pk else .5;own=sorted([(-(v[0]-base*sum(v))/np.sqrt(sum(v)*base*(1-base)+1e-9),k) for k,v in c.nb.items() if sum(v)>=10])[:400] if 0<base<1 else [];pick=[(k,t,1) for t,k in own if t<-1 and k not in taken]+pick
        L=C5[Q].astype('i2');nd=d.max()+1;deep=[]
        for l,t,src in pick[:260]:
            cur,ct=list(l),t
            m=np.ones(len(Q),bool)
            for x in cur: m&=L[:,x//5]==x%5
            while len(cur)<c.MAX and m.sum()>=200:
                i=np.flatnonzero(m);i=c.r.choice(i,6000,False) if len(i)>6000 else i;li=L[i];fc=np.arange(c.F)[None]*5+li;gd=(li>=0);key=(d[i][:,None]*c.F5+fc)[gd];W=np.bincount(key,np.repeat(res[i][:,None],c.F,1)[gd],nd*c.F5).reshape(nd,c.F5);C=np.bincount(key,minlength=nd*c.F5).reshape(nd,c.F5);tt=W.sum(0)/np.sqrt((W*W).sum(0)+1e4);tt[(C.sum(0)<100)|((C>0).sum(0)<8)]=0
                for x in cur: tt[x//5*5:x//5*5+5]=0
                x=int((tt*np.sign(ct)).argmax())
                if abs(tt[x])<abs(ct)+.7 or tt[x]*ct<=0: break
                cur.append(x);ct=tt[x];m&=L[:,x//5]==x%5
            if len(cur)>len(l) and tuple(sorted(cur)) not in taken: deep.append((cur,ct,src+2));taken.add(tuple(sorted(cur)))
        n=sum(c.add(l,np.sign(t),src) for l,t,src in deep+pick);R=c.state==2;T=np.triu(c.La/np.sqrt(c.Lq+1e4),1);T[c.LN<100]=0;T[~R]=0;T[:,~R]=0;o=abs(np.diag(c.La/np.sqrt(c.Lq+1e4)));gain=abs(T)-np.maximum(o[:,None],o[None]);gain[abs(T)<2.5]=-9;k=np.argpartition(-gain.ravel(),c.NL)[:c.NL];k=k[gain.ravel()[k]>0];c.L2[:]=-1;c.L2[:len(k)]=np.c_[k//c.NC,k%c.NC];c.reset(c.F+c.S+c.NC+np.arange(c.NL));return n,len(deep)
    def trust(c):   # his own decision: from forecasts he made before the outcome, is there any cut and way out he believes in? If not he refuses everything
        H=c.OOS[-6:];best=(0,None);tab=[]
        for w in range(-1,NEX):
            p=[(h['p'].max(1),h['y'][np.arange(len(h['y'])),h['p'].argmax(1)]) if w<0 else (h['p'][:,w],h['y'][:,w]) for h in H]
            for q in QS:
                s=[]
                for (a,b),h in zip(p,H): k=a>=np.quantile(a,q);s+=list(pd.Series(b[k]).groupby(h['d'][k]).agg(['sum','size']).itertuples(index=False))
                s=np.array(s,float)
                if len(s)<8: continue
                m=s[:,0].sum()/s[:,1].sum();se=np.sqrt(((s[:,0]-m*s[:,1])**2).sum())/s[:,1].sum();low=m-2*se;tab.append((round(m,2),round(se,2),w,q,int(s[:,1].sum())));
                if low>best[0] and s[:,1].sum()>=20: best=(low,(w,q,round(m,2),round(se,2),int(s[:,1].sum())))
        c.policy=best[1];return sorted(tab,key=lambda z:-z[0]+2*z[1])[:3]
def level(X,E):
    Q=np.empty(X.shape,'u1')
    for z in range(X.shape[1]): q=np.searchsorted(E[z],X[:,z],'right').astype('u1');q[~np.isfinite(X[:,z])]=255;Q[:,z]=q
    return Q
def month(ds,prev,ctx,E,late,J):
    def one(d,p):
        r=featm.day(d,p,*ctx,late=late);return (level(r[0],E) if E is not None else r[0],)+r[1:5]
    global NMS
    if E is None: r=featm.day(ds[0],prev[ds[0]],*ctx,late=late);NMS=(r[5],r[6]);R=[one(d,prev[d]) for d in ds[:4]];x=np.concatenate([q[0] for q in R]);i=np.random.default_rng(0).permutation(len(x))[:60000];x=x[i];E=np.stack([np.nanquantile(z[np.isfinite(z)],np.linspace(0,1,33)[1:-1]) if np.isfinite(z).any() else np.zeros(31) for z in x.T]);del x,R
    R=Parallel(J)(delayed(one)(d,prev[d]) for d in ds);M=pd.concat([q[4] for q in R],ignore_index=True);o=np.lexsort((M.s.values.astype(str),M.t.values,M.d.values.astype(str)));return E,[np.concatenate([q[k] for q in R])[o] for k in range(4)]+[M.iloc[o].reset_index(drop=True)]
def auc(p,w):
    from scipy.stats import rankdata
    k=np.isfinite(p);p,w=p[k],w[k];a,b=w.sum(),(~w).sum();return float((rankdata(p)[w].sum()-a*(a+1)/2)/(a*b)) if a and b else .5
def run(arm,seed,out,J=3):
    global NMS
    t0=time.time();late=arm=='late';SY,DS,DF,DD=featm.ready();ctx=(SY,DF,DD);prev=dict(zip(DS[1:],DS[:-1]));DS=DS[1:];MO=sorted({d[:7] for d in DS});E=None;c=None;rep=[];store=None;os.makedirs(out,exist_ok=True);r=np.random.default_rng(seed);skip='';nmon=int(os.environ.get('MONTHS','99'))
    if os.environ.get('WAKE'):
        z=pickle.load(gzip.open(os.environ['WAKE']));c,E,skip,store,rep=z['child'],z['E'],z['until'],z['store'],z['rep'];NMS=(c.NM,c.SN);A=c.A;c.OOS=[dict(p=h['p'],y=h['y'].astype('f4'),d=h['d']) for h in c.OOS];print('woke up after',skip,'rules',int((c.state==2).sum()),'last seal',c.hash,flush=True)
        if c.memory:
            u=np.triu_indices(c.F5)
            def un(p,f): W=np.zeros((c.F5,c.F5),'f4');W[u]=f(p.astype('f4'));W.T[u]=W[u];return W
            A.N=un(A.N,lambda z:z);A.a=[un(z,lambda z:z*64) for z in A.a];A.q=[un(z,lambda z:z*z) for z in A.q]
    for mi,mo in enumerate(MO[:nmon]):
        if mo<=skip or os.environ.get('LESSON',mo)!=mo: continue
        assert mi==0 or c is not None,'a lesson needs the mind of the lesson before'
        ds=[d for d in DS if d[:7]==mo];E,(Q,Y,Yfull,S,M)=month(ds,prev,ctx,E,late,J);d=pd.factorize(M.d)[0];n=len(Q);tt=M.t.values;tf=time.time()-t0
        if arm=='mixed':   # outcomes dealt again among the stocks of the same minute
            g=d*1000+tt;o=np.lexsort((r.random(n),g));b=np.argsort(g,kind='stable');Y=Y.copy();Y[b]=Y[o];Yfull=Y
        if c is None or arm=='forget': old=c;c=Child(Q.shape[1],S.shape[1],*NMS,seed,memory=arm!='forget');c.OOS=old.OOS if old else [];c.policy=old.policy if old else None;c.dec=old.dec if old else []
        fin=np.isfinite(Y);YT=np.clip(Y,-60,80)/25;BT=np.where(fin,(Y>0)*1.,np.nan).astype('f4');mem=np.zeros((n,3),'f4');first=mi==0 and not skip;D=[np.flatnonzero(d==z) for z in range(len(ds))];P=np.full(Y.shape,np.nan,'f4');PB=P.copy();Zs=[]
        def learn(j,lr,QQ=Q,SS=S,mm=mem,yy=YT,bb=BT):
            for a in range(0,len(j),1024): k=j[a:a+1024];X=c.inp(QQ[k],SS[k],mm[k]);[N.step(X,yy[k],bb[k],lr) for N in c.nets]
        def study(i,Z):   # the links see the day; the notes written before it are judged
            if c.memory:
                c.day+=1;k=i[fin[i].all(1)] if not late else i;k=r.choice(k,9000,False) if len(k)>9000 else k
                y=np.clip(np.nan_to_num(Y[np.ix_(k,[18 if not late else 18,5])]),-60,80);c.A.see(onehot(Q[k]),y);z=Z[np.searchsorted(i,np.sort(k))] if c.state.any() else Z[:0]
                if len(z): c.judge(z,np.clip(np.nan_to_num(Y[np.sort(k),18]),-60,80))
        dec=[];line=dict(month=mo,n=n,school=first)
        if first or arm=='forget' and rep==[]: 
            # the first month: day by day, forecasting each day before learning it
            for z,i in enumerate(D):
                if z>=5: X=c.inp(Q[i],S[i],mem[i]);P[i],PB[i]=c.think(X)
                study(i,np.zeros((len(i),c.NC),'f4'));a=np.concatenate(D[:z+1]);learn(np.r_[i,r.choice(a,min(len(a),2*len(i)))],1e-3)
        else:   # THE EXAM: a month never seen, the brain closed for the whole of it
            trail=[]
            for z,i in enumerate(D):
                Z=c.act(Q[i]) if c.memory else None;X=c.inp(Q[i],S[i],mem[i],Z);mem[i]=c.recall(X);X[:,-3:]=mem[i] if c.memory else X[:,-3:];P[i],PB[i]=c.think(X);trail.append(P[i]);h=np.concatenate(trail[-6:-1]) if len(trail)>1 else P[i]
                for kind,pol in(('his own',c.policy),('practice',(-1,.999))):
                    if pol is None: continue
                    w,q=pol[:2];sc=P[i].max(1) if w<0 else P[i][:,w];hs=h.max(1) if w<0 else h[:,w];k=np.flatnonzero(sc>=np.quantile(hs,q));seen=set()
                    for x in k:
                        if M.s[i[x]] in seen: continue
                        seen.add(M.s[i[x]]);ew=int(P[i[x]].argmax()) if w<0 else w;v=dict(kind=kind,d=ds[z],s=M.s[i[x]],t=int(tt[i[x]]),out=EXN[ew],promise=round(float(sc[x]),2),chance=round(float(PB[i[x],ew]),3));g=c.why(X[x],ew);top=np.argsort(-g)[:6];v['why']=[c.iname(u) for u in top];c.hash=hashlib.sha256((c.hash+json.dumps(v,sort_keys=True)).encode()).hexdigest()[:16];v['seal']=c.hash;v.update(i=int(i[x]),w=ew);dec.append(v)
            for v in dec: y=float(Y[v['i'],v['w']]);v['got']=round(y,2) if np.isfinite(y) else 0.;v['best'],v['worst'],v['after']=[round(float(M[k][v['i']]),2) for k in('best','worst','after')];v['setups']=[c.SN[u] for u in np.flatnonzero(S[v['i']])]
        k=np.isfinite(P[:,0]);line.update(auc=[round(auc(P[k&fin[:,w],w],Y[k&fin[:,w],w]>0),4) for w in(4,6,14,16,18)],all=[round(float(np.nanmean(Y[k][:,w])),2) for w in(4,6,14,16,18)],top1=[round(float(np.nanmean(Y[k&fin[:,w],w][P[k&fin[:,w],w]>=np.quantile(P[k&fin[:,w],w],.99)])),2) for w in(4,6,14,16,18)],bottom10=[round(float(np.nanmean(Y[k&fin[:,w],w][P[k&fin[:,w],w]<=np.quantile(P[k&fin[:,w],w],.1)])),2) for w in(4,6,14,16,18)],top10=[round(float(np.nanmean(Y[k&fin[:,w],w][P[k&fin[:,w],w]>=np.quantile(P[k&fin[:,w],w],.9)])),2) for w in(4,6,14,16,18)],win=[[round(float((Y[k&fin[:,w],w]>0).mean()),3),round(float((Y[k&fin[:,w],w][P[k&fin[:,w],w]>=np.quantile(P[k&fin[:,w],w],.99)]>0).mean()),3)] for w in(4,6,14,16,18)])
        for kind in('his own','practice'): g=[v for v in dec if v['kind']==kind];line[kind]=dict(n=len(g),mean=round(float(np.mean([v['got'] for v in g])),2),sum=round(float(np.sum([v['got'] for v in g])),1),win=round(float(np.mean([v['got']>0 for v in g])),3),said=round(float(np.mean([v['chance'] for v in g])),3)) if g else dict(n=0)
        line['policy']=c.policy
        # AFTER the exam: his own losers reviewed with what he knew before the month, then the month is studied with his mistakes repeated most
        if c.memory and not first:
            T=c.A.t(0)
            for v in dec:
                if v['kind']!='practice': continue
                lv=C5[Q[v['i']]];ix=np.flatnonzero(lv>=0)*5+lv[lv>=0];t2=np.triu(T[np.ix_(ix,ix)]);u=np.unravel_index(t2.argmin(),t2.shape);v['warn']=[c.name(ix[q]) for q in u];v['warn_t']=round(float(t2.min()),2);v['nwarn']=int((t2<-3).sum());v['ngood']=int((t2>3).sum());zr=c.act(Q[v['i']][None])[0]>0;v['rules_bad']=[c.nname(q) for q in np.flatnonzero(zr&(c.state==2)&(c.say<0))[:5]];v['rules_good']=[c.nname(q) for q in np.flatnonzero(zr&(c.state==2)&(c.say>0))[:5]]
                for a,b in np.argwhere(t2<-2)[:3000]: q=c.nb.setdefault(tuple(sorted({int(ix[a]),int(ix[b])})),[0,0]);q[0 if v['got']<=0 else 1]+=1
                c.EMB.append(c.inp(Q[[v['i']]],S[[v['i']]],mem[[v['i']]])[0].astype('f2'));c.EY.append(v['got'])
        audit=None
        if c.memory and not first:
            zz=c.act(Q);ya=np.clip(np.nan_to_num(Y[:,18]),-60,80);ya=ya-ya.mean();W=np.stack([zz[i].T@ya[i] for i in D]);nn=zz.sum(0);tm=W.sum(0)/np.sqrt((W*W).sum(0)+1e3)*c.say;res={}
            for nm_,q in(('rules',(c.state==2)&(nn>=30)),('notes',(c.state==1)&(nn>=30))): res[nm_]=dict(tested=int(q.sum()),held=round(float((tm[q]>0).mean()),3) if q.any() else None,strongly=round(float((tm[q]>2).mean()),3) if q.any() else None,against=round(float((tm[q]<-2).mean()),3) if q.any() else None)
            q=np.flatnonzero((c.state>0)&(nn>=30));o=q[np.argsort(tm[q])];sh=lambda z:dict(rule=c.nname(z),says='good' if c.say[z]>0 else 'bad',proven=bool(c.state[z]==2),cases=int(nn[z]),dollars=round(float(W[:,z].sum()/nn[z]),2),t=round(float(tm[z]),1));audit=dict(**res,wrong=[sh(z) for z in o[:12]],right=[sh(z) for z in o[::-1][:12]]);del zz
        line['audit']=audit
        sur=np.nan_to_num(np.nanmean(abs(np.nan_to_num(P)/25-YT),1),nan=0.)
        if not first:
            for i in D: study(i,c.act(Q[i]) if c.memory else None)
        bad=np.array([v['i'] for v in dec if v['got']<=0],int)
        for ep in range(2):
            p=sur**2+1e-3;j=np.r_[r.permutation(n),r.choice(n,n//2,p=p/p.sum()),np.repeat(bad,3)];ln=3e-4 if not first else 5e-4
            if store is not None and arm!='forget':   # old months beside the new one, so he does not forget
                so=store;q=so['w']/so['w'].sum();jo=r.choice(len(q),min(len(q),n),p=q);a=j[r.permutation(len(j))]
                for z in range(0,max(len(a),len(jo)),8192):
                    if len(a[z:z+8192]): learn(a[z:z+8192],ln)
                    if len(jo[z:z+8192]): learn(jo[z:z+8192],ln,so['Q'],so['S'],so['m'],so['Y'],so['B'])
            else: learn(j[r.permutation(len(j))],ln)
        grown=c.grow(Q,np.clip(np.nan_to_num(Y[:,18]),-60,80),d) if c.memory else (0,0)
        p=sur**2+1e-2;kp=np.unique(np.r_[r.choice(n,min(n,50000),False,p/p.sum()),r.choice(n,min(n,40000),False),[v['i'] for v in dec]].astype(int));new=dict(Q=Q[kp],S=S[kp],m=mem[kp],Y=YT[kp],B=BT[kp],w=sur[kp]**.5+.3);store=new if store is None or arm=='forget' else {q:np.concatenate([store[q],new[q]]) for q in new};store['w']=store['w'].copy();store['w'][bad[:0]]=1
        kk=np.flatnonzero(k);kk=kk if len(kk)<250000 else np.sort(r.choice(kk,250000,False));c.OOS=c.OOS[-5:]+[dict(p=P[kk].astype('f2'),y=np.nan_to_num(Y[kk]).astype('f4'),d=d[kk])];top=c.trust();c.dec+=[{q:v[q] for q in v if q!='i'} for v in dec];line.update(notes=int((c.state==1).sum()),rules=int((c.state==2).sum()),joined=int((c.L2[:,0]>=0).sum()),grown=grown,deep=int(((c.lit>=0).sum(1)>2).sum()),fallen=dict(c.fallen),next=c.policy,near=top,secs=round(time.time()-t0),feat=round(tf));rep.append(line);print(json.dumps(line),flush=True)
        json.dump(dict(arm=arm,seed=seed,lesson=mo,months=rep,decisions=c.dec,rules=[dict(rule=c.nname(z),says='good' if c.say[z]>0 else 'bad',state=int(c.state[z]),source=['link','his own losers','deeper link','deeper, his own losers'][c.src[z]],cases=int(c.live[z,0]),days=int(c.live[z,3]),dollars=round(float(c.live[z,1]/max(c.live[z,0],1)),2)) for z in np.flatnonzero(c.state>0)],joined=[[c.nname(a),c.nname(b)] for a,b in c.L2 if a>=0]),open(f'{out}/{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
        if late and not first: np.savez_compressed(f'{out}/late-{mo}.npz',y=Y[:,[4,6,14,16,18]].astype('f2'),p=P[:,[4,6,14,16,18]].astype('f2'),d=M.d.values.astype('U10'),s=M.s.values.astype('U8'),t=tt)
        if os.environ.get('SAVE'): keep(c,E,mo,store,rep,f'{out}/{arm}{seed}-brain.pkl.gz')
def keep(c,E,mo,store,rep,f):
    import copy;x=copy.copy(c);x.OOS=[dict(p=h['p'],y=h['y'].astype('f2'),d=h['d']) for h in c.OOS];i=np.arange(len(store['w']))
    if c.memory: A=copy.copy(c.A);u=np.triu_indices(c.F5);A.N=A.N[u].astype('f2');A.a=[(z[u]/64).astype('f2') for z in A.a];A.q=[np.sqrt(z[u]).astype('f2') for z in A.q];x.A=A
    if len(i)>500000: q=store['w']/store['w'].sum();i=np.sort(np.random.default_rng(0).choice(len(q),500000,False,q))
    with gzip.open(f,'wb',1) as g: pickle.dump(dict(child=x,E=E,until=mo,store={k:v[i] for k,v in store.items()},rep=rep),g,protocol=4)
if __name__=='__main__': run(sys.argv[1],int(sys.argv[2]),os.environ.get('RES','resm'),int(os.environ.get('J','3')))
