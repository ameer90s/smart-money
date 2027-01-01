# The child. One brain that is saved every month and never starts again. Every night, as promised to the user:
# 1 compares its forecast with what happened, for everything it took AND everything it left
# 2 repeats the biggest mistakes more, with old cases beside them
# 3 a note becomes a rule only after 100 later cases on different days agree; a rule that stops working falls
# 4 says a chance of winning; when its word leaves reality it stops itself until the word is right again
# 5 starts with the notebook of ideas that already failed (mistakes.json)
# 6 writes decision, chance and reasons before the outcome, chained by hash; rules never change from one case
# Every indicator, alone and every two together, is open to it. Nothing is frozen.
import numpy as np,pandas as pd,pickle,glob,os,sys,json,time,hashlib,gzip
from scipy.stats import norm
EX=[(t,s) for t in('+2%','+4%','close') for s in('no stop','3% stop','1.5% stop')];NEAR=[2,5,8];LZ=np.r_[norm.ppf((np.arange(32)+.5)/32),np.zeros(224)].astype('f4');C5=np.r_[np.arange(32)*5//32,np.full(224,-1)].astype(int);LVL=['very low','low','middle','high','very high']
class Net:
    def __init__(s,k,seed): s.r=np.random.default_rng(seed);s.W=[(s.r.normal(0,1/np.sqrt(a),(a,b))).astype('f4') for a,b in zip(k[:-1],k[1:])];s.W[-1]*=.1;s.b=[np.zeros(b,'f4') for b in k[1:]];s.m=[[np.zeros_like(p),np.zeros_like(p)] for p in s.W+s.b];s.t=0
    def f(s,X,keep=False):
        h=X;a=[X]
        for i,(W,b) in enumerate(zip(s.W,s.b)): h=h@W+b;h=np.maximum(h,0) if i<len(s.W)-1 else h;a.append(h)
        return a if keep else h
    def step(s,X,Y,B,lr,drop=.2,dec=3e-4):   # Y: dollars of the nine ways out; B: won or not
        if drop: X=X*((s.r.random((1,X.shape[1]))>drop)/(1-drop)).astype('f4')
        a=s.f(X,True);o=a[-1];K=Y.shape[1];e=np.clip(np.nan_to_num(o[:,:K]-Y),-1.5,1.5);q=np.nan_to_num(1/(1+np.exp(-np.clip(o[:,K:],-20,20)))-B)*.5;g=(np.c_[e,q]/len(X)).astype('f4');gW=[];gb=[]
        for i in range(len(s.W)-1,-1,-1):
            gW.append(a[i].T@g);gb.append(g.sum(0))
            if i: g=(g@s.W[i].T)*(a[i]>0)
        s.t+=1;G=gW[::-1]+gb[::-1];k=len(s.W)
        for i,(P,q,m) in enumerate(zip(s.W+s.b,G,s.m)): m[0]*=.9;m[0]+=.1*q;m[1]*=.999;m[1]+=.001*q*q;P-=(lr*(m[0]/(1-.9**min(s.t,9999)))/(np.sqrt(m[1]/(1-.999**min(s.t,99999)))+1e-7)).astype('f4');P-=(lr*dec*P if i<k else 0)
class Links:   # one cell for each level of each indicator and one link for every two; each remembers dollars day by day, so a busy day counts once
    def __init__(s,n): s.n=n;s.N=np.zeros((n,n),'f4');s.a=np.zeros((n,n),'f4');s.q=np.zeros((n,n),'f4');s.mu=0.;s.k=0.
    def see(s,O,y,dec=.9992): s.mu=(s.mu*s.k+y.sum())/(s.k+len(y));s.k=.998*(s.k+len(y));w=O.T@(O*(y-s.mu)[:,None]).astype('f4');s.N*=dec;s.a*=dec;s.q*=dec;s.N+=O.T@O;s.a+=w;w*=w;s.q+=w
    def t(s): return s.a/np.sqrt(s.q+1e4)
def onehot(Q): n,F=Q.shape;c=C5[Q];O=np.zeros((n,F*5),'f4');i,j=np.nonzero(c>=0);O[i,j*5+c[i,j]]=1;return O
def permday(Y,d,r):
    o=np.arange(len(d))
    for x in np.split(o,np.flatnonzero(np.diff(d))+1): o[x[0]:x[-1]+1]=r.permutation(x)
    return Y[o]
class Child:
    NC=640;NL=160
    def __init__(c,F,S,NM,SN,seed=1,K=3,memory=True):
        c.F=F;c.S=S;c.NM=NM;c.SN=SN;c.memory=memory;c.F5=F*5;c.dim=F+S+c.NC+c.NL+3;c.nets=[Net([c.dim,192,64,18],seed*10+i) for i in range(K)];c.A=[Links(c.F5),Links(c.F5)] if memory else [];c.LK=Links(c.NC);c.r=np.random.default_rng(seed)
        # a note: two conditions, what it says, the day it was written, and only what happened AFTER that
        c.note=np.full((c.NC,2),-1);c.say=np.zeros(c.NC);c.born=np.zeros(c.NC,int);c.state=np.zeros(c.NC,int);c.src=np.zeros(c.NC,int);c.live=np.zeros((c.NC,4));c.rec=np.zeros((c.NC,3));c.L2=np.full((c.NL,2),-1);c.nb={};c.hist=[];c.ndays=0
        c.picks=[];c.log=[];c.hash='start';c.EMB=[];c.EY=[];c.stop={};c.cal={};c.pool={};c.fallen=[];c.hours=[0,0]
    def act(c,Qb):
        L=C5[Qb];Z=np.zeros((len(Qb),c.NC),'f4');k=np.flatnonzero(c.note[:,0]>=0)
        if len(k): a,b=c.note[k,0],c.note[k,1];Z[:,k]=(L[:,a//5]==a%5)&(L[:,b//5]==b%5)
        return Z
    def inp(c,Q,S,mem):
        n=len(Q);X=np.zeros((n,c.dim),'f4');X[:,:c.F]=LZ[Q];X[:,c.F:c.F+c.S]=S*2.
        if c.memory:
            g=c.F+c.S;Z=c.act(Q);R=c.state==2;X[:,g:g+c.NC]=Z*(R*1.5).astype('f4');k=np.flatnonzero(c.L2[:,0]>=0)   # only proven rules speak to the brain
            if len(k): X[:,g+c.NC+k]=Z[:,c.L2[k,0]]*Z[:,c.L2[k,1]]*1.5
            X[:,-3:]=mem
        return X
    def reset(c,sl):
        for N in c.nets: N.W[0][sl]=0;N.m[0][0][sl]=0;N.m[0][1][sl]=0
    def recall(c,X):
        if not c.memory or len(c.EY)<200: return np.zeros((len(X),3),'f4')
        N=c.nets[0];h=N.f(X,True)[1];G=N.f(np.array(c.EMB[-2500:],'f4'),True)[1];h=h/(np.linalg.norm(h,axis=1,keepdims=True)+1e-6);G=G/(np.linalg.norm(G,axis=1,keepdims=True)+1e-6);y=np.array(c.EY[-2500:],'f4');C=h@G.T;k=np.argpartition(-C,25,1)[:,:25];v=y[k];return np.c_[np.clip(v.mean(1)/15,-3,3),(v>0).mean(1)*2-1,np.take_along_axis(C,k,1).mean(1)].astype('f4')
    def think(c,X): o=sum(N.f(X) for N in c.nets)/len(c.nets);return o[:,:9]*25,1/(1+np.exp(-np.clip(o[:,9:],-20,20)))
    def why(c,x,w):
        g=np.zeros(c.dim)
        for N in c.nets: a=N.f(x[None],True);q=N.W[2][:,w]*(a[2][0]>0);q=(N.W[1]@q)*(a[1][0]>0);g+=(N.W[0]@q)*x*25/len(c.nets)
        return g
    def word(c,tr,p):   # what its own past says a promise of p is really worth, learned from its last 400 written decisions
        q=c.cal.get(tr,[])[-400:]
        if len(q)<60: return p
        x=np.array([z[0] for z in q]);y=np.array([z[1] for z in q],float);w=np.exp(-((x-p)/.06)**2/2);return float((w@y+8*p*.0+8*y.mean())/(w.sum()+8))
    def name(c,z): return f'{c.NM[z//5]} = {LVL[z%5]}'
    def iname(c,z):
        g=c.F+c.S
        if z<c.F: return c.NM[z]
        if z<g: return 'set-up '+c.SN[z-c.F]
        if z<g+c.NC: q=c.note[z-g];return 'rule: '+c.name(q[0])+' with '+c.name(q[1])
        if z<g+c.NC+c.NL: return 'two rules joined: '+' + '.join(c.name(k) for q in c.L2[z-g-c.NC] if q>=0 for k in c.note[q])
        return ['memory: dollars of the most similar past picks','memory: how many of them won','memory: how similar'][z-c.dim+3]
    def add(c,x,y,say,src):
        k=np.flatnonzero(c.note[:,0]<0)
        if not len(k): return -1
        z=k[0];c.note[z]=(x,y);c.say[z]=say;c.born[z]=c.ndays;c.state[z]=1;c.src[z]=src;c.live[z]=0;c.rec[z]=0;return z
    def drop(c,z,why):
        c.fallen.append(dict(note=[c.name(k) for k in c.note[z]],said='good' if c.say[z]>0 else 'bad',was='rule' if c.state[z]==2 else 'note',cases=int(c.live[z,0]),days=int(c.live[z,3]),dollars=round(float(c.live[z,1]/max(c.live[z,0],1)),2),why=why));c.note[z]=-1;c.state[z]=0;z=[int(z)];c.reset(c.F+c.S+np.array(z));c.LK.N[z]=0;c.LK.N[:,z]=0;c.LK.a[z]=0;c.LK.a[:,z]=0;c.LK.q[z]=0;c.LK.q[:,z]=0
        k=np.flatnonzero((c.L2==z[0]).any(1));c.L2[k]=-1;c.reset(c.F+c.S+c.NC+k) if len(k) else 0
    def night_notes(c,Z,y):   # every note is judged only on days after it was written
        r=y-c.A[0].mu;n=Z.sum(0);s=Z.T@r;k=c.note[:,0]>=0;c.live[k,0]+=n[k];c.live[k,1]+=s[k];c.live[k,2]+=s[k]**2;c.live[k,3]+=n[k]>0;c.rec*=.985;c.rec[k,0]+=n[k];c.rec[k,1]+=s[k];c.rec[k,2]+=s[k]**2
        t=c.live[:,1]/np.sqrt(c.live[:,2]+1e3)*c.say;tr=c.rec[:,1]/np.sqrt(c.rec[:,2]+1e3)*c.say
        for z in np.flatnonzero(k):
            if c.state[z]==1 and c.live[z,0]>=100 and c.live[z,3]>=20:
                if t[z]>=2: c.state[z]=2;c.hist.append((c.ndays,'rule',int(z)))
                elif (t[z]<0 and (c.src[z]<2 or c.live[z,3]>=250)) or c.live[z,3]>=500: c.drop(z,'did not hold after it was written')   # the ideas that already failed are not forgotten before a full year
            elif c.state[z]==2 and tr[z]<-1: c.drop(z,'stopped working')
            elif c.state[z]==1 and c.ndays-c.born[z]>500: c.drop(z,'too rare')
    def grow(c):   # once a month: new notes from the strongest links and from what its losers had in common
        taken={tuple(x) for x in c.note if x[0]>=0};use={}
        for x in c.note[c.note[:,0]>=0]:
            for z in x: use[z//5]=use.get(z//5,0)+1
        cand=[]
        for L in c.A: T=np.triu(L.t());T[L.N<400]=0;v=abs(T).ravel();k=np.argpartition(-v,20000)[:20000];k=k[np.argsort(-v[k])];cand.append([(int(z//c.F5),int(z%c.F5),float(T.ravel()[z]),0) for z in k])
        pk=[q for q in c.picks if q['track']=='free'];base=np.mean([q['got']<=0 for q in pk]) if pk else .5;own=[(k[0],k[1],-(v[0]-base*sum(v))/np.sqrt(sum(v)*base*(1-base)+1e-9),1) for k,v in c.nb.items() if sum(v)>=12];own=sorted([z for z in own if z[2]<-1],key=lambda z:z[2])[:400]
        room=(c.note[:,0]<0).sum();m=0
        for group in (own,[z for p in zip(*cand) for z in p]):
            lim=room//3 if group is own else room
            for x,y,t,src in group:
                if m>=lim: break
                if (x,y) in taken or (x//5==y//5 and x!=y) or use.get(x//5,0)>=12 or use.get(y//5,0)>=12 or (src==0 and abs(t)<3): continue
                if c.add(x,y,np.sign(t),src)<0: break
                taken.add((x,y));m+=1;use[x//5]=use.get(x//5,0)+1;use[y//5]=use.get(y//5,0)+1
        R=c.state==2;T=np.triu(c.LK.t(),1);T[c.LK.N<100]=0;T[~R]=0;T[:,~R]=0;o=abs(np.diag(c.LK.t()));gain=abs(T)-np.maximum(o[:,None],o[None]);gain[abs(T)<2.5]=-9;k=np.argsort(-gain.ravel())[:c.NL];k=k[gain.ravel()[k]>0];want=[(int(z//c.NC),int(z%c.NC)) for z in k];have={tuple(x):z for z,x in enumerate(c.L2) if x[0]>=0};keep={have[x] for x in want if x in have};free=[z for z in range(c.NL) if z not in keep]
        if free: c.L2[free]=-1;c.reset(c.F+c.S+c.NC+np.array(free))
        for x in want:
            if x not in have and free: c.L2[free.pop()]=x
    def decide(c,d,ids,P,B,X,t,ss,M,cost=None):   # before the outcome: who, how out, what chance, why
        out=[]
        for tr,ws in(('free',list(range(9))),('near stop',NEAR)):
            sc=P[:,ws].max(1);ex=np.array(ws)[P[:,ws].argmax(1)];h=c.pool.setdefault(tr,[]);H=np.concatenate(h[-40:]) if h else sc;cut=np.quantile(H,1-min(.5,4*max(len(h[-40:]),1)/len(H)));h.append(sc);got=set();st=c.stop.setdefault(tr,False)
            for z in np.flatnonzero(sc>=cut):
                if len(got)==2: break
                if ss[z] in got: continue
                got.add(ss[z]);say=float(B[z,ex[z]]);real=c.word(tr,say);g=c.why(X[z],ex[z]);top=np.argsort(-g)[:6];past=[q['got'] for q in c.picks if q['track']==tr and q['promise']>=sc[z]][-150:]
                q=dict(d=d,s=M[z][0],t=int(t[z]),i=int(ids[z]),track=tr,ex=int(ex[z]),promise=float(sc[z]),say=say,chance=real,sure=bool(not st and len(past)>=30 and np.mean(past)>0),stopped=bool(st),why=[c.iname(k) for k in top],why_d=[round(float(g[k]),2) for k in top],ix=int(z))
                c.hash=hashlib.sha256((c.hash+json.dumps({k:v for k,v in q.items() if k!='ix'},sort_keys=True)).encode()).hexdigest()[:16];q['hash']=c.hash;out.append(q)
        return out
    def after(c,new,Q,X,y,best,worst):   # the review of every trade it took, with only what it knew before
        if c.memory: T=c.A[0].t()
        for q in new:
            z=q.pop('ix');q['got']=float(y[z,q['ex']]);q['best']=round(float(best[z]),2);q['worst']=round(float(worst[z]),2);tr=q['track'];c.cal.setdefault(tr,[]).append((q['say'],q['got']>0));c.picks.append(q)
            if tr=='free' and c.memory:
                lv=C5[Q[z]];ix=np.flatnonzero(lv>=0)*5+lv[lv>=0];t2=np.triu(T[np.ix_(ix,ix)]);dg=np.diag(t2);u=np.unravel_index(t2.argmin(),t2.shape);q['warn1']=c.name(ix[dg.argmin()]);q['warn1_t']=round(float(dg.min()),2);q['warn2']=[c.name(ix[k]) for k in u];q['warn2_t']=round(float(t2.min()),2);q['nwarn']=int((t2<-3).sum());q['ngood']=int((t2>3).sum());Zr=c.act(Q[z][None])[0]>0;q['rules_bad']=int((Zr&(c.state==2)&(c.say<0)).sum());q['rules_good']=int((Zr&(c.state==2)&(c.say>0)).sum())
                for a,b in np.argwhere(t2<-2.5)[:400]: v=c.nb.setdefault((int(ix[a]),int(ix[b])),[0,0]);v[0 if q['got']<=0 else 1]+=1
                c.EMB.append(X[z].copy());c.EY.append(q['got'])
        for tr in c.stop:   # its word against reality over the last 100 decisions
            p=[q for q in c.picks if q['track']==tr][-100:]
            if len(p)>=60:
                gap=np.mean([q['chance'] for q in p])-np.mean([q['got']>0 for q in p]);was=c.stop[tr];c.stop[tr]=bool(gap>.10 or (was and gap>.04))
                if was!=c.stop[tr]: c.hist.append((c.ndays,'stops itself' if c.stop[tr] else 'trusts itself again',tr,round(float(gap),3)))
def load(src,late,arm,seed):
    E,NM,SN=pickle.load(open(f'{src}/names.pkl','rb'));T=sorted(os.path.basename(f)[:-4] for f in glob.glob(f'{src}/*.npz'));M=pd.concat([pd.read_pickle(f'{src}/{x}.pkl') for x in T],ignore_index=True);o=np.lexsort((M.s.values.astype(str),M.t.values,M.d.values.astype(str)));n=len(M);inv=np.empty(n,int);inv[o]=np.arange(n);Q=Y=S=None;a=0
    for x in T:
        with np.load(f'{src}/{x}.npz') as p:
            q,y,s=p['Q2' if late else 'Q'],p['Y2' if late else 'Y'],np.unpackbits(p['S'],1)[:,:len(SN)]
            if Q is None: Q=np.empty((n,q.shape[1]),'u1');Y=np.empty((n,9),'f4');S=np.empty((n,len(SN)),'u1')
            j=inv[a:a+len(q)];Q[j]=q;Y[j]=y;S[j]=s;a+=len(q)
    M=M.iloc[o].reset_index(drop=True);NM=NM+(['so far $','highest since','lowest since'] if late else []);d=pd.factorize(M.d)[0];Yr=Y
    if arm=='mixed': Y=permday(Y,d,np.random.default_rng(seed+99))
    return E,NM,SN,M,Q,S,Y,Yr,d
def run(arm,seed,src,out,first='2019-01-01',last='2026'):
    t0=time.time();late=arm=='late';E,NM,SN,M,Q,S,Y,Yr,d=load(src,late,arm,seed);n=len(Q);D0=np.flatnonzero(np.r_[True,np.diff(d)>0]);D1=np.r_[D0[1:],n];ds=M.d.values.astype(str);print(arm,seed,'events',n,'indicators',Q.shape[1],'set-ups',len(SN),'days',len(D0),round(time.time()-t0),'s',flush=True)
    c=Child(Q.shape[1],len(SN),NM,SN,seed,memory=arm!='forget');YT=np.clip(Y,-60,80)/25;BT=np.where(np.isfinite(Y),(Y>0)*1.,np.nan).astype('f4');mem=np.zeros((n,3),'f4');sur=np.zeros(n,'f4');PR=np.full((n,9),np.nan,'f4');PB=np.full((n,9),np.nan,'f4');tt=M.t.values;ss=pd.factorize(M.s)[0];sn=M.s.values.astype(str);best,worst=M.best.values,M.worst.values;r=np.random.default_rng(seed);os.makedirs(out,exist_ok=True);miss=[]
    if os.path.exists('mistakes.json') and c.memory and not late:   # the notebook it starts with
        IX={k:z for z,k in enumerate(NM)}
        for m in json.load(open('mistakes.json'))['notes']: p=[IX[a]*5+b for a,b in m['if']];z=c.add(min(p),max(p),-1,2);print('from the notebook:',m['idea'],flush=True)
    skip=''
    if os.environ.get('WAKE'): z=pickle.load(gzip.open(os.environ['WAKE']));c=wake(z['child']);skip=z['until'];print('woke up: until',skip,'notes',int((c.state==1).sum()),'rules',int((c.state==2).sum()),'decisions',len(c.picks),'last seal',c.hash,flush=True)
    def learn(j,lr):
        for a in range(0,len(j),1024): k=j[a:a+1024];X=c.inp(Q[k],S[k],mem[k]);[N.step(X,YT[k],BT[k],lr) for N in c.nets]
    school=int(np.searchsorted(ds[D0],first));school=max(school,60);mo=''
    if skip: school=0
    done=skip
    for w,(a,b) in enumerate(zip(D0,D1)):
        if ds[a]>=last: break
        if ds[a]<=skip: continue
        i=np.arange(a,b);ok=np.isfinite(Y[i]).all(1);c.ndays=w;done=ds[a]
        if w>=school:
            X=c.inp(Q[i],S[i],mem[i]);mem[i]=c.recall(X);X[:,-3:]=mem[i] if c.memory else 0;P,B=c.think(X);PR[i]=P;PB[i]=B;new=[] if late else c.decide(ds[a],i,P,B,X,tt[i],ss[i],[(x,) for x in sn[i]])
            # the night: forecast against outcome for all of them, taken or left
            e=np.nanmean(np.abs(P/25-YT[i]),1);sur[i]=np.nan_to_num(e)
            if not late:
                c.after(new,Q[i],X,Y[i],best[i],worst[i]);left=np.setdiff1d(np.arange(len(i)),[q['i']-a for q in new]);g=left[np.argsort(-np.nan_to_num(Y[i][left,6]))[:1]]
                if len(g): miss.append((ds[a],sn[i[g[0]]],int(tt[i[g[0]]]),round(float(Y[i[g[0]],6]),1),round(float(P[g[0],6]),1)))
        if c.memory:
            O=onehot(Q[i][ok]);yy=np.clip(Y[i][ok],-60,80)
            for L,g in zip(c.A,(8,4)): L.see(O,yy[:,g])
            Z=c.act(Q[i][ok]);c.LK.see(Z,yy[:,8]);c.night_notes(Z,yy[:,8]) if len(Z) else 0
            if w>=120 and w%20==0: c.grow()
        if w==school-1:
            for ep in range(3): learn(r.permutation(b),1e-3)
        elif w>=school and ok.any():
            m=len(i);old=a-1-np.minimum(r.exponential(.35*a,3*m).astype(int),a-1);cand=a-1-np.minimum(r.exponential(.35*a,8*m).astype(int),a-1);p=sur[cand]**2+1e-3;hard=r.choice(cand,2*m,p=p/p.sum());p=sur[i]**2+1e-3;tod=r.choice(i,2*m,p=p/p.sum());j=np.r_[i,tod,old,hard];bad=np.array([q['i'] for q in c.picks if q['got']<=0][-800:],int);j=np.r_[j,r.choice(bad,min(len(bad),m//5+1))] if len(bad) and c.memory else j;learn(j[r.permutation(len(j))],3e-4)
        if (w%60==0 or b==n) and w:
            p=[q for q in c.picks if q['track']=='free'][-120:];p2=[q for q in c.picks if q['track']=='near stop'][-120:];print(ds[a],'notes',int((c.state==1).sum()),'rules',int((c.state==2).sum()),'joined',int((c.L2[:,0]>=0).sum()),'fallen',len(c.fallen),'taken',len(c.picks),'last 120: free',round(np.mean([q['got'] for q in p]),1) if p else '','near',round(np.mean([q['got'] for q in p2]),1) if p2 else '','said/real',(round(np.mean([q['chance'] for q in p]),2),round(np.mean([q['got']>0 for q in p]),2)) if p else '','stopped',c.stop,round(time.time()-t0),'s',flush=True)
        if os.environ.get('SAVE') and ds[a][:7]!=mo and ds[a][5:7] in('01','07'): mo=ds[a][:7];save(c,out,arm,seed,E,ds[a])
    save(c,out,arm,seed,E,done);R=pd.DataFrame(c.picks)
    if late: np.savez_compressed(f'{out}/{arm}{seed}-late.npz',p=PR.astype('f2'),b=PB.astype('f2'),d=ds.astype('U10'),s=sn.astype('U8'),t=tt);return
    R['real']=[float(Yr[i,x]) for i,x in zip(R.i,R.ex)];R.to_pickle(f'{out}/{arm}{seed}-picks.pkl');yr=np.array([x[:4] for x in ds]);res=[]
    for y in sorted(set(yr)):
        j=np.flatnonzero((yr==y)&np.isfinite(PR[:,0]))
        if len(j): res.append(dict(y=y,n=len(j),all=Y[j].mean(0).round(1).tolist(),top1=[round(float(Y[j[PR[j,k]>=np.quantile(PR[j,k],.99)],k].mean()),1) for k in range(9)],top10=[round(float(Y[j[PR[j,k]>=np.quantile(PR[j,k],.9)],k].mean()),1) for k in range(9)],said=[[round(float(PB[j,k][q].mean()),3),round(float((Y[j,k][q]>0).mean()),3)] for k in(0,8) for q in [PB[j,k]>=np.quantile(PB[j,k],.9)]]))
    R['Y']=R.d.str[:4];sm=dict(arm=arm,seed=seed,rank=res,picks=[dict(track=a,y=y,n=len(g),mean=round(g.got.mean(),2),win=round((g.got>0).mean(),3),said=round(g.chance.mean(),3),sure_n=int(g.sure.sum()),sure=round(g[g.sure].got.mean(),2) if g.sure.any() else None) for (a,y),g in R.groupby(['track','Y'])],notes=int((c.state==1).sum()),rules=int((c.state==2).sum()),joined=int((c.L2[:,0]>=0).sum()),fallen=len(c.fallen),missed=miss[-400:]);json.dump(sm,open(f'{out}/{arm}{seed}-summary.json','w'));print(pd.DataFrame(sm['picks']).to_string());print(json.dumps(res))
def compact(c):
    import copy
    x=copy.copy(c);iu=np.triu_indices(c.F5) if c.memory else None;pk=lambda L,u:dict(n=L.n,mu=L.mu,k=L.k,N=np.sqrt(L.N[u]).astype('f2'),a=(L.a[u]/64).astype('f2'),q=np.sqrt(L.q[u]/4096).astype('f2'));x.A=[pk(L,iu) for L in c.A];x.LK=pk(c.LK,np.triu_indices(c.NC));x.EMB=[np.asarray(z,'f2') for z in c.EMB[-2500:]];x.EY=c.EY[-2500:];x.nb={k:v for k,v in c.nb.items() if sum(v)>=3};return x
def wake(x):
    def un(p):
        L=Links(p['n']);u=np.triu_indices(p['n'])
        for k,f in(('N',lambda z:z*z),('a',lambda z:z*64),('q',lambda z:z*z*4096)): M=getattr(L,k);M[u]=f(p[k].astype('f4'));M.T[u]=M[u]
        L.mu,L.k=p['mu'],p['k'];return L
    x.A=[un(p) for p in x.A];x.LK=un(x.LK);return x
def save(c,out,arm,seed,E,day):
    if os.environ.get('SAVE'):
        with gzip.open(f'{out}/{arm}{seed}-brain.pkl.gz','wb',4) as f: pickle.dump(dict(child=compact(c),edges=E,until=day),f)
    nt=lambda z:dict(a=c.name(c.note[z,0]),b=c.name(c.note[z,1]),says='good' if c.say[z]>0 else 'bad',state={1:'note',2:'rule'}[c.state[z]],source={0:'link',1:'its own losers',2:'notebook of failed ideas'}[c.src[z]],cases=int(c.live[z,0]),days=int(c.live[z,3]),dollars=round(float(c.live[z,1]/max(c.live[z,0],1)),2))
    json.dump(dict(until=day,rules=[nt(z) for z in np.flatnonzero(c.state==2)],notes=[nt(z) for z in np.flatnonzero(c.state==1)],joined=[[nt(z) for z in q] for q in c.L2 if q[0]>=0],fallen=c.fallen[-3000:],history=c.hist,last_hash=c.hash,diary=c.picks),open(f'{out}/{arm}{seed}-notebook.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
if __name__=='__main__': run(sys.argv[1],int(sys.argv[2]),os.environ.get('OUT','q'),os.environ.get('RES','res'),os.environ.get('FIRST','2019-01-01'),os.environ.get('LAST','2026'))
