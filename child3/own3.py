# Lesson 3 (user, 2 Jan). The same child, now with a school of two years: 2023 and 2024. What changed is what he may look at and how things are tied together, never what he should think:
# 1 his notebook covers all he has lived, both what he took and what he left, right or wrong; 2 he sees the stocks that move like this one; 3 every indicator keeps a record on days nobody had learned from: what goes on proving itself weighs more, what stops weighs less;
# 4 after a mistake he is tested again on OTHER days, never on the same ones; 5 two weeks of 2025 are the exam, once, with his brain closed.
import numpy as np,pandas as pd,os,sys,json,time,pickle
from multiprocessing import Pool
import own,own2,featm,books
from own import *
from own2 import xs
from books import Book,Full,DT,KX,NM,SN
from scipy.stats import rankdata
F=len(NM);FK=len(KX);GRP=np.array([group(k) for k in NM]);LIM=float(os.environ.get('MINUTES','270'))*60
NEW=dict(kin=(0,1.5,0),notes=(300,3000,'log'),reach=(15,500,'log'),proof=(0,1,0),even=(0,1,0));own.RNG.update(NEW);RV=own.REV+['reach','even']
C3={};LIVED=os.environ.get('LIVED','2025-01-01')   # from here on his older brothers have lived these days already: nobody is ranked by them
def day3(d,mix,full=False):
    k=(d,mix,full)
    if k not in C3:
        for x in [q for q in C3 if q[2]==full][:-(2 if full else 90)]: C3.pop(x)
        C3[k]=(Full if full else Book)(d,mix)
    return C3[k]
def grow(b):   # a brother from before the school gets the new eyes, blind at birth
    if 'Wg' not in b.P: b.P['Wg']=np.zeros((FK+1,b.g['H1']),'f4');b.mo['Wg']=[np.zeros((FK+1,b.g['H1']),'f4') for _ in range(2)]
    for k in NEW:
        if k not in b.g: b.g[k]=draw(b.r,k)
    b.trust=np.ones(F+FK,'f4');b.bank=None;return b
def scale3(s): return s.gate[s.grp]*s.trust[:F]
def kscale(s): return s.g['kin']*np.r_[s.trust[F:],1].astype('f4')
def allm3(s,D,rows=None):   # a whole day, at every moment he looks
    g,P=s.g,s.P;rows=np.arange(D.n) if rows is None else rows;M=D.M;gt=s.scale();kt=s.kscale();H=np.empty((len(rows),M),'f4');last,ti,qi=D.last,D.ti,D.qi;sc=[s.gate[10],s.gate[11],s.gate[12]];L1,L5=g['look1'],g['look5'];nf=g['nf'];yS=s.conv(D.RS[None],P['K2'],g['k1']);FS=np.concatenate([roll(yS,10,'mean'),roll(yS,L1,'mean'),roll(yS,L1,'max')],2)[0][last]*sc[2];cS=FS@P['Wc'][6*nf:];nt=qi.max()+1;t0=max(0,int(last[0])-L1-g['k1']-2);t1=max(0,int(ti[0])+66-L5-g['k5']-2)
    for a in range(0,len(rows),120):
        i=rows[a:a+120];Q=np.asarray(D.Q[i][:,:nt]);A=(LZ[Q.reshape(-1,F)]*gt)@P['Wq']+(np.unpackbits(D.S[i][:,:nt],2)[:,:,:s.NS].reshape(-1,s.NS).astype('f4')*(2*s.gate[9]))@P['Ws']
        if g['kin']>0: A+=(DT[np.asarray(D.N[i][:,:nt]).reshape(-1,FK)]*kt[:-1])@P['Wg'][:-1]+np.repeat(D.tight[i],nt)[:,None]*kt[-1]*P['Wg'][-1]
        A=A.reshape(len(i),nt,-1)[:,qi];y=s.conv(D.R1[i,t0:],P['K0'],g['k1']);f=np.concatenate([roll(y,10,'mean'),roll(y,L1,'mean'),roll(y,L1,'max')],2)[:,last-t0]*sc[0];A+=f@P['Wc'][:3*nf];y=s.conv(D.R5[i,t1:],P['K1'],g['k5']);f=np.concatenate([roll(y,2,'mean'),roll(y,L5,'mean'),roll(y,L5,'max')],2)[:,ti+66-t1]*sc[1];A+=f@P['Wc'][3*nf:6*nf]+cS[None]+P['b1'];h=np.maximum(np.maximum(A,0)@P['W2']+P['b2'],0);H[a:a+120]=(h@P['Wo'])[:,:,0]*25+P['bo'][0]*25
        if s.bank is not None and g['recall']>0: H[a:a+120]+=g['recall']*s.remember(h.reshape(-1,h.shape[2])).reshape(len(i),M)
    return H
def gather3(s,D,i,m):
    g=s.g;t=D.qi[m];last=D.last[m];t5_=D.ti[m];k1,k5,L1,L5=g['k1'],g['k5'],g['look1'],g['look5'];X=LZ[np.asarray(D.Q[i,t])]*s.scale();Z=np.unpackbits(D.S[i,t],1)[:,:s.NS].astype('f4')*(2*s.gate[9]);A1=last[:,None]-np.arange(L1+k1-2,-1,-1)[None];A5=(t5_+66)[:,None]-np.arange(L5+k5-2,-1,-1)[None];f=lambda R,ix:np.where((ix>=0)[...,None],R[i[:,None],np.maximum(ix,0)],0);rs=np.where((A1>=0)[...,None],D.RS[np.maximum(A1,0)],0);return X,Z,f(D.R1,A1),f(D.R5,A5),rs,np.c_[DT[np.asarray(D.N[i,t])],D.tight[i]]*s.kscale()
def forward3(s,B,keep=False,rng=None):
    g,P=s.g,s.P;X,Z,a,b,c,N=B;dr=g['drop'] if rng is not None else 0
    if dr: X=X*((rng.random((1,X.shape[1]))>dr)/(1-dr)).astype('f4');N=N*((rng.random((1,N.shape[1]))>dr)/(1-dr)).astype('f4')
    C=[];FE=[]
    for R,K,k,sh,sc in((a,'K0',g['k1'],10,s.gate[10]),(b,'K1',g['k5'],2,s.gate[11]),(c,'K2',g['k1'],10,s.gate[12])):
        n,T,q=R.shape;U=np.lib.stride_tricks.sliding_window_view(R,k,1).transpose(0,1,3,2).reshape(n,T-k+1,k*q);y=np.maximum(U@P[K],0);am=y.argmax(1);C.append((U,y,am,sh,sc,K));FE+=[y[:,-sh:].mean(1)*sc,y.mean(1)*sc,np.take_along_axis(y,am[:,None],1)[:,0]*sc]
    fc=np.concatenate(FE,1);h1=np.maximum(X@P['Wq']+Z@P['Ws']+fc@P['Wc']+N@P['Wg']+P['b1'],0);h2=np.maximum(h1@P['W2']+P['b2'],0);o=(h2@P['Wo'])[:,0]+P['bo'][0];return (o,X,Z,C,fc,h1,h2,N) if keep else (o,h2)
def back3(s,c,e,inputs=False):
    P=s.P;o,X,Z,C,fc,h1,h2,N=c;g={};d=e[:,None].astype('f4');g['Wo']=h2.T@d;g['bo']=d.sum(0);d=(d@P['Wo'].T)*(h2>0);g['W2']=h1.T@d;g['b2']=d.sum(0);d=(d@P['W2'].T)*(h1>0)
    if inputs: return (d@P['Wq'].T)*X,(d@P['Ws'].T)*Z,(d@P['Wc'].T)*fc,(d@P['Wg'].T)*N
    g['Wq']=X.T@d;g['Ws']=Z.T@d;g['Wc']=fc.T@d;g['Wg']=N.T@d;g['b1']=d.sum(0);df=d@P['Wc'].T;nf=s.g['nf']
    for z,(U,y,am,sh,sc,K) in enumerate(C):
        a,b,m=[df[:,(3*z+q)*nf:(3*z+q+1)*nf]*sc for q in range(3)];dy=np.repeat((b/y.shape[1])[:,None],y.shape[1],1);dy[:,-sh:]+=a[:,None]/min(sh,y.shape[1]);np.put_along_axis(dy,am[:,None],np.take_along_axis(dy,am[:,None],1)+m[:,None],1);dy*=y>0;g[K]=U.reshape(-1,U.shape[2]).T@dy.reshape(-1,nf)
    return g
def worth3(s,D,H,rows=None):   # what holding really gave from each moment, had he followed himself
    g=s.g;X=D.D if rows is None else D.D[rows];G=np.zeros_like(H);M=D.M;nx=np.zeros(len(H),'f4');fa=g['far']**D.dt;real_n=nx
    for m in range(M-1,-1,-1):
        if m<M-1: ho=H[:,m+1]>g['sellat'];nx=np.where(ho,g['follow']*G[:,m+1]+(1-g['follow'])*H[:,m+1],0)*fa;real=np.where(ho,real_n,0)
        else: real=np.zeros(len(H),'f4')
        G[:,m]=X[:,m]+nx;real_n=X[:,m]+real;s._r[:,m]=real_n
    return G
def adam(s,g,lr):
    s.t+=1
    for k,v in g.items(): m=s.mo[k];m[0]*=.9;m[0]+=.1*v;m[1]*=.999;m[1]+=.001*v*v;s.P[k]-=(lr*(m[0]/(1-.9**min(s.t,9999)))/(np.sqrt(m[1]/(1-.999**min(s.t,99999)))+1e-7)+(lr*s.g['dec']*s.P[k] if k[0] in 'WK' else 0)).astype('f4')
B_=own.Brother;B_.scale,B_.kscale,B_.allm,B_.gather,B_.forward,B_.back,B_.worth=scale3,kscale,allm3,gather3,forward3,back3,worth3
def sk3(H,T,rel): a,b=H,np.clip(T,-60,80);return corr(a-a.mean(0),b-b.mean(0)) if rel else corr(a,b)
# ---------- his word against what happened
def xs3(com,z,cost): return np.stack([np.ones_like(z),com/10,z,np.maximum(z-2,0),(cost-5)/5],-1)
def split(H): com=H.mean(0)[None].repeat(len(H),0);rel=H-com;return com,(rel/(rel.std()+.1)).astype('f4')
def worthword3(s,full):   # each day is one experience of the market; with no evidence his word is worth nothing
    A=np.diag([1/3.**2,1/2.**2,1/3.**2,1/3.**2,1/2.**2]).astype(float);b=np.zeros(5);L=np.diag([1/1.**2]+[1/.4**2]*4);z=np.array([np.log(.27/.73),0,0,0,0]);days=s.say3[-250:];w0=20 if full else 8
    for q in days: X=xs3(q[:,0],q[:,1],q[:,2]);w=w0/len(q)/900;A+=w*X.T@X;b+=w*X.T@q[:,3]
    th=z.copy()
    if days:
        X=np.concatenate([xs3(q[:,0],q[:,1],q[:,2]) for q in days]);y=np.concatenate([q[:,4] for q in days]);w=np.concatenate([np.full(len(q),3*w0/len(q)) for q in days])
        for _ in range(12): p=1/(1+np.exp(-np.clip(X@th,-30,30)));th=th-np.linalg.solve((X*(w*p*(1-p))[:,None]).T@X+L,X.T@(w*(p-y))+L@(th-z))
    s.word3=(np.linalg.solve(A,b),th)
def opinion(s,D,H,new=True):   # what he thinks it is worth, corrected by what his word was worth until now, and the chance he gives it
    if new: com,z=split(H);X=xs3(com,z,D.cost);w=s.word3
    else: com=H.mean(0)[None].repeat(D.n,0);X=xs(com,H-com,D.cost,s.sd);w=s.word
    Hc=(X@w[0]).astype('f4');return Hc-D.cost,1/(1+np.exp(-np.clip(X@w[1],-30,30)))
def trade3(s,D,H,V,C):
    n=D.n;held=np.full(n,-1);T=[];M=D.M;mar=s.g['margin'];th=s.th if s.th is not None else 1e9;pr=0;sure=np.zeros(n,bool);end=D.mm[-1]
    for m in range(M):
        mi=int(D.mm[m]);out=(held>=0)&((H[:,m]<=s.g['sellat'])|(m==M-1)) if m else np.zeros(n,bool)
        for i in np.flatnonzero(out): a=held[i];buy=D.o[i,a]*(1+D.sp[i,a]/2);se=D.o[i,m]*(1-D.sp[i,m]/2);p=D.o[i,a:m+1];T.append((int(i),int(a),int(m),float(1000*(se/buy-1)-2),float(V[i,a]),float(100*(p.max()/buy-1)),float(100*(p.min()/buy-1)),float(D.cost[i,a]),float(C[i,a]),int(sure[i])));held[i]=-1
        if mi<end-10:
            f=(held<0)&~out;k=f&(V[:,m]>mar);held[k]=m;sure[k]=True;f&=~k
            if pr<10:
                x=np.flatnonzero(f&(V[:,m]>th));x=x[np.argsort(-V[x,m])][:10-pr]
                if not len(x) and mi%60==45 and len(T)+(held>=0).sum()<=mi//60: x=np.array([int(np.where(f,V[:,m],-1e9).argmax())])
                held[x]=m;sure[x]=False;pr+=len(x)
    return T
def newth(s,V,full):   # how good a stock must look to be among the best six of a whole market: judged by the best of each stock on the last days
    mx=V[:,:max(1,V.shape[1]-(10 if full else 1))].max(1);s.mxs=(s.mxs if hasattr(s,'mxs') else [])+[mx.astype('f4')];s.mxs=s.mxs[-40:]
    if full: s.th=float(np.sort(mx)[::-1][min(6,len(mx)-1)])
    else: a=np.sort(np.concatenate(s.mxs))[::-1];s.th=float(a[min(int(len(a)*6/1065),len(a)-1)])
# ---------- the record of every indicator, on days before anyone learned from them
def record(a):
    d,mix=a;D=day3(d,mix);X=np.concatenate([LZ[D.Q],DT[D.N]],2);y=((D.o[:,-1:]/D.o[:,:-1]-1)/D.adr[:,None]).clip(-3,3).astype('f4');net=1000*(D.o[:,-1:]/D.o[:,:-1]-1)-D.cost;y=y-y.mean(0);y/=y.std(0)+1e-6;out=np.zeros((5,X.shape[2]));c=0
    for m in range(0,D.M,2):
        x=X[:,m];x0=x-x.mean(0);sd=x0.std(0);l=(x0*y[:,m:m+1]).mean(0)/np.where(sd>.05,sd,np.inf);hi,lo=x>=np.quantile(x,2/3,0),x<=np.quantile(x,1/3,0);w=(net[:,m]>0).astype('f4')[:,None];v=np.clip(net[:,m],-60,80).astype('f4')[:,None];out+=np.stack([l,(w*hi).sum(0)/np.maximum(hi.sum(0),1),(w*lo).sum(0)/np.maximum(lo.sum(0),1),(v*hi).sum(0)/np.maximum(hi.sum(0),1),(v*lo).sum(0)/np.maximum(lo.sum(0),1)]);c+=1
    return out/c
def proven(R):   # blocks x indicators -> how far each one has proved itself: 0 nothing, 1 sure
    if len(R)<3: return None
    w=.97**np.arange(len(R))[::-1];w=w/w.sum();m=(R*w[:,None]).sum(0);v=((R-m)**2*w[:,None]).sum(0);t=m/np.sqrt(v*(w**2).sum()/(1-(w**2).sum())+1e-12);return np.where(np.abs(m)>1e-9,np.sqrt(np.maximum(0,1-1/np.maximum(t*t,1e-9))),np.nan),t
def trustof(s,pv,nb): 
    if pv is None: return np.ones(F+FK,'f4')
    return np.where(np.isfinite(pv),1+s.g['proof']*min(1,nb/10)*(1.5*np.nan_to_num(pv)-.5),1).astype('f4')
# ---------- the notebook
def read_notes(s,mix,full=False):   # read again with today's eyes
    s.bank=None;q=s.note
    if len(q)<100 or s.g['recall']<=0: return
    ds=sorted({x[0] for x in q});r=s.r;far=s.g['reach']*3;p=np.exp(-(len(ds)-1-np.arange(len(ds)))/far);pick=set(r.choice(ds,min(len(ds),120),False,p=p/p.sum()));o=pd.DataFrame([x for x in q if x[0] in pick],columns=['d','i','m','y']);k=int(s.g['notes'])
    if len(o)>k: o=o.iloc[np.sort(r.permutation(len(o))[:k])]
    B=[];Y=[]
    for d,x in o.groupby('d'): _,h=s.forward(s.gather(day3(d,mix,full),x.i.values,x.m.values));B.append(h);Y.append(x.y.values)
    B=np.concatenate(B);Y=np.concatenate(Y).astype('f4');s.bank=(B/(np.linalg.norm(B,axis=1,keepdims=True)+1e-6),np.clip(Y-Y.mean(),-60,80))
def write_notes(s,d,D,V,R,T):   # what he took and what he left, whichever way it went
    r=s.r;Y=R-R.mean(0);j=np.argwhere(V>=np.quantile(V,.9));j=j[r.permutation(len(j))[:30]];k=np.c_[r.integers(0,D.n,30),r.integers(0,D.M,30)]
    for i,m in [(t[0],t[1]) for t in T[:40]]+[tuple(x) for x in j]+[tuple(x) for x in k]: s.note.append((d,int(i),int(m),float(Y[i,m])))
    s.note=s.note[-30000:]
# ---------- learning
def seta(s,D,H,G,R,g):
    w=np.ones_like(H);buy=H>D.cost;won=R>D.cost;w+=g['accl']*(buy&~won)+g['refw']*(~buy&won&(R>D.cost+5))+g['refl']*(~buy&~won&(H>np.quantile(H,.9)))+g['big']*np.minimum(np.abs(H-G)/15,4);return D,G,np.log(w)
def review3(s,sets,nb,g):
    keep=s.g;s.g=dict(keep,**g);r=s.r;com=min(1.,5*len(sets)/nb);ev=s.g['even']
    for b in range(nb):
        P=[];T=[];W=[]
        for z in r.integers(0,len(sets),8):
            D,G,lw=sets[z];ms=r.integers(0,D.M-1,2);q=lw[:,ms]-np.log(-np.log(r.random((D.n,2))));k=min(48,D.n//2);i=np.argpartition(-q,k,0)[:k].T.ravel();m=np.repeat(ms,k);P.append(s.gather(D,i,m));T.append(G[i,m]);W.append(np.clip((.035/np.maximum(D.adr[i],.005))**ev,.3,3))
        if len({x[0].shape[0] for x in P})>1: n=min(x[0].shape[0] for x in P)//2;cut=[np.r_[np.arange(n),x[0].shape[0]//2+np.arange(n)] for x in P];P=[tuple(y[c] for y in x) for x,c in zip(P,cut)];T=[x[c] for x,c in zip(T,cut)];W=[x[c] for x,c in zip(W,cut)]
        B=tuple(np.concatenate([x[j] for x in P]) for j in range(6));c=s.forward(B,True,r);e=np.clip(c[0]-np.concatenate(T)/25,-1.5,1.5)*np.concatenate(W);q=e.reshape(16,-1);mm=q.mean(1,keepdims=True);e=((q-mm)+(1-s.g['rel'])*mm*com).ravel()/len(e);adam(s,s.back(c,e.astype('f4')),s.g['lr'])
    s.g=keep
def found3(s,keep):   # which of his reasons stood with the winners against the others of the same moment, on days new to him
    i=[];C=[];Y=[]
    for D,H,G,R in keep:
        ms=s.r.choice(D.M-1,4,False);i=np.tile(np.arange(D.n),4);m=np.repeat(ms,D.n);c=s.forward(s.gather(D,i,m),True);a,b,f,n=s.back(c,np.ones(len(i),'f4'),True);nf=s.g['nf'];x=np.c_[a,b,np.stack([f[:,3*nf*w:3*nf*(w+1)].sum(1) for w in range(3)],1),n]*25;x=x.reshape(4,D.n,-1);x=x-x.mean(1,keepdims=True);y=np.clip(R[i,m],-60,80).reshape(4,-1);y=y-y.mean(1,keepdims=True);C.append((x*y[:,:,None]).mean((0,1)));Y.append(np.abs(x).mean((0,1)))
    return np.mean(C,0).astype('f4'),np.mean(Y,0).astype('f4')
def block(a):   # two weeks of the school: he trades them new, sees what happened, reviews in his own way, and is tested on other days
    s,new,study,past,tests,mix,pv,nb=a;t0=time.time();s.trust=trustof(s,pv,nb);read_notes(s,mix);keep=[];res=dict(days=[])
    for d in new:
        D=day3(d,mix);H=s.allm(D);V,C=opinion(s,D,H);T=trade3(s,D,H,V,C);G,R=s.targets(D,H);net=R-D.cost;win=net>0;y=np.array([t[3] for t in T]) if T else np.zeros(0);top=V>=np.quantile(V,.99);com,z=split(H)
        res['days'].append([d,len(T),round(float(y.sum()),1),int((y>0).sum()),round(float(net[top].mean()),2),round(sk3(H,R,True),4),round(sk3(H,R,False),4),round(float(net.mean()),2),round(float(C[top].mean()),3),round(float(win[top].mean()),3)]);
        if d<LIVED: s.fit.append((float(y.sum()),float(net[top].mean()),sk3(H,R,True)))
        r=s.r;j=np.argwhere(V>=np.quantile(V,.95));j=j[r.permutation(len(j))[:150]];i,m=np.r_[r.integers(0,D.n,300),j[:,0]],np.r_[r.integers(0,D.M,300),j[:,1]];
        if d<LIVED: s.say3.append(np.stack([com[i,m],z[i,m],D.cost[i,m],np.clip(R[i,m],-90,120),win[i,m]],1).astype('f4'))
        s.say3=s.say3[-250:];newth(s,V,False);keep.append((D,H,G,R,V,T))
    worthword3(s,False);res['found']=found3(s,[x[:4] for x in keep])
    # shown his mistakes; he mends them his own way; the test is on other days
    r=s.r;q=[]
    for d in tests: D=day3(d,mix);h=s.allm(D);q.append((D,s.targets(D,h)[1],h))
    score=lambda f:float(np.mean([sk3(f(x),x[1],True) for x in q])) if q else 0.
    b0=score(lambda x:x[2]);z=snap(s);tries=[];ok=False;mine=[x[:4] for x,d in zip(keep,new) if d in study];no=min(len(past),int(24+20*s.g['old']));op=[]
    if no:
        p=np.exp(-np.arange(len(past))[::-1]/s.g['reach'])+1e-4
        for d in r.choice(past,no,False,p=p/p.sum()): D=day3(d,mix);h=s.allm(D);op.append((D,h)+s.targets(D,h))   # his new mistakes are read among many older days, so that two weeks do not fill his head
    for k in range(3):
        g={} if k==0 else {c:(nudge(r,c,s.g[c]) if r.random()<.6 else s.g[c]) for c in RV}
        if k: g['lr']=g.get('lr',s.g['lr'])*.5**(k-1)
        gg=dict(s.g,**g);review3(s,[seta(s,*x,gg) for x in mine+op],int(gg['batches']*1.5*float(os.environ.get('PACE','1'))),g);Pn={c:v.copy() for c,v in s.P.items()};best=(-9,1.)
        for al in((1.,.4) if q else(1.,)):   # he may keep the whole of what he read, or only part of it
            s.P={c:z[0][c]+al*(Pn[c]-z[0][c]) for c in Pn};a1=score(lambda x:s.allm(x[0])) if q else 1.
            if a1>best[0]: best=(a1,al)
        tries.append([round(best[0],4),best[1]])
        if best[0]>b0+1e-4: ok=True;s.g.update(g);s.P={c:z[0][c]+best[1]*(Pn[c]-z[0][c]) for c in Pn};break
        restore(s,z)
    for (D,H,G,R,V,T),d in zip(keep,new):
        if d in study: write_notes(s,d,D,V,R,T)
    s.bank=None;res.update(before=round(b0,4),tries=tries,mended=ok,secs=round(time.time()-t0));return s,res
def root(b): return b.tree[0]
def teach3(B,r,w=80):
    q=standing(B,w);o=np.argsort(q)[::-1];a=int(o[0]);other=[int(x) for x in o if root(B[x])!=root(B[a])];good=[a,other[0] if other else int(o[1])];ch=[]
    for bad,gd in zip([int(x) for x in o[::-1] if int(x) not in good][:2],good):
        if q[bad]>=q[gd]: continue
        c=pickle.loads(pickle.dumps(B[gd]));c.r=np.random.default_rng(int(r.integers(1<<31)));c.tree=c.tree+[bad]
        for k in own.RNG:
            if k in('H1','H2','nf','k1','k5','look1','look5'): continue
            if r.random()<.35: c.g[k]=nudge(r,k,c.g[k])
        for z in range(len(GROUPS)):
            if r.random()<.08: c.gate[z]=1-c.gate[z]
        B[bad]=c;ch.append([gd,bad])
    return ch
# ---------- can he tell a winner from a loser (user, 2 Jan: in every report). Both are shown to him at the same minute; winner = bought then and held to the close it pays after the cost. 50 of 100 is luck
def ability(D,H):
    w=(1000*(D.o[:,-1:]/D.o[:,:-1]-1)-D.cost)>0;n=D.n;q=np.argsort(np.argsort(D.adr))*10//n;ms=range(0,D.M-10,5);a=[];t=[];hi=[];lo=[];al=[]
    def pairs(h,y):
        k=int(y.sum());m=len(y)-k
        if not k or not m: return 0.,0
        r=rankdata(h);return float(r[y].sum()-k*(k+1)/2),k*m
    for m in ms:
        h=H[:,m];y=w[:,m];a.append(pairs(h,y));t+=[pairs(h[q==z],y[q==z]) for z in range(10)];o=np.argsort(-h);hi.append(y[o[:n//10]].mean());lo.append(y[o[-(n//10):]].mean());al.append(y.mean())
    f=lambda x:100*sum(v[0] for v in x)/max(1,sum(v[1] for v in x));return dict(any=f(a),twins=f(t),high=100*float(np.mean(hi)),low=100*float(np.mean(lo)),allwin=100*float(np.mean(al)))
def blindpick(D,T):   # the same minutes bought and sold, but any stock: what chance would have given in his place
    if not len(T): return [0,0.,0.]
    x=[1000*(D.o[:,b]*(1-D.sp[:,b]/2)/(D.o[:,a]*(1+D.sp[:,a]/2))-1)-2 for _,a,b in T];return [len(T),float(np.mean([(v>0).mean() for v in x]))*100,float(np.mean([v.mean() for v in x]))]
# ---------- the exam: nothing is learned here
ED=np.array([0,.1,.15,.2,.25,.3,.35,.4,.45,.5,.6,.7,1.01])
def exam(a):
    s,d,mix,new,who=a;D=day3(d,mix,True);H=s.allm(D);V,C=opinion(s,D,H,new);T=trade3(s,D,H,V,C);R=s.targets(D,H)[1];net=R-D.cost;win=net>0;y=np.array([t[3] for t in T]) if T else np.zeros(0);top=V>=np.quantile(V[:,::5],.995);hold=1000*(D.o[:,-1:]/D.o[:,:-1]-1)
    res=dict(d=d,n=len(T),sure=sum(t[9] for t in T),total=float(y.sum()),won=int((y>0).sum()),said=float(np.mean([t[8] for t in T])) if T else None,top=float(net[top].mean()),topwin=float(win[top].mean()),topsaid=float(C[top].mean()),sk=sk3(H[:,::3],R[:,::3],False),skr=sk3(H[:,::3],R[:,::3],True),skh=sk3(H[:,::3],hold[:,::3],True),base=float(net.mean()),basewin=float(win.mean()))
    bought={t[0] for t in T};no=np.array([i for i in range(D.n) if i not in bought]);bm=V[no][:,:D.M-10].argmax(1);rn=net[no,bm];res['refused']=[int((rn>0).sum()),int((rn<=0).sum())];res['trades']=[[str(D.sy[t[0]]),t[1],t[2]]+[round(x,3) for x in t[3:]] for t in T];bi=np.digitize(C[:,::3],ED)-1;w=win[:,::3];res['match']=[[int((bi==k).sum()),round(float(C[:,::3][bi==k].mean()),3),round(float(w[bi==k].mean()),3)] if (bi==k).any() else [0,0,0] for k in range(12)];newth(s,V,True);res['ability']=ability(D,H);res['blind']=blindpick(D,[t[:3] for t in T]);return s.th,res,H.astype('f2'),V.astype('f2'),C.astype('f2')
def council(s,d,mix,HV):   # all the brothers together, one opinion each
    D=day3(d,mix,True);H,V,C=[np.mean([x[k].astype('f4') for x in HV],0) for k in range(3)];T=trade3(s,D,H,V,C);R=s.targets(D,H)[1];net=R-D.cost;y=np.array([t[3] for t in T]) if T else np.zeros(0);top=V>=np.quantile(V[:,::5],.995);hold=1000*(D.o[:,-1:]/D.o[:,:-1]-1);newth(s,V,True);return dict(ability=ability(D,H),blind=blindpick(D,[t[:3] for t in T]),d=d,n=len(T),total=float(y.sum()),won=int((y>0).sum()),top=float(net[top].mean()),skr=sk3(H[:,::3],R[:,::3],True),skh=sk3(H[:,::3],hold[:,::3],True),trades=[[str(D.sy[t[0]]),t[1],t[2]]+[round(x,3) for x in t[3:]] for t in T])
def main(arm,seed,ex):
    t0=time.time();os.makedirs(ST,exist_ok=True);RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);BR=os.environ.get('BRAINS','');N=int(os.environ.get('BROTHERS','12'));mix=seed if arm=='mixed' else None;r=np.random.default_rng(3000+seed+(50 if mix else 0));old=[]
    if BR: old=pickle.load(open(f'{BR}/own-L2-{arm}{seed}-brains.pkl','rb'))['B']
    for b in old: grow(b);b.g['kin']=0.
    sess=sorted(x[:-4] for x in os.listdir(books.BOOK) if x.endswith('.npz'));SY,DS,DF,DD=featm.ready();books.LRT=books.returns();prev=dict(zip(DS[1:],DS[:-1]));a,b=ex.split(':');xd=[x for x in DS[1:] if a<=x<=b];assert sess[-1]<xd[0];lived=sorted({x[0] for z in old for x in z.mem[-600:]})
    with Pool(max(1,NW-1)) as p: p.map(books.whole,[(d,prev[d],(SY,DF,DD)) for d in lived+xd],chunksize=1)
    print('school',len(sess),sess[0],sess[-1],'| whole days of his last notes',len(lived),'| exam',xd[0],xd[-1],round(time.time()-t0),'s',flush=True)
    # the family that goes to school: his best brothers of different roots, and new ones who start from nothing
    B=[]
    if old:
        q=standing(old,10);o=[int(x) for x in np.argsort(-q)];first={};[first.setdefault(root(old[x]),x) for x in o];keep=list(first.values());keep+=[x for x in o if x not in keep];B=[pickle.loads(pickle.dumps(old[x])) for x in keep[:N//2]]
        for z in B: z.g['kin']=draw(z.r,'kin')
    B+=[grow(own.Brother(seed*100+5000+z+(500 if mix else 0),F,len(SN),GRP)) for z in range(N-len(B))]
    for z in B: z.fit=[];z.note=[];z.say3=[];z.mxs=[];z.th=None;z.log=[];worthword3(z,False)
    check=sess[4::5];n0=len(B);SB=int(os.environ.get('BLOCK','10'));blocks=[sess[k:k+SB] for k in range(0,len(sess),SB)];out=dict(arm=arm,seed=seed,school=[],NM=None);REC=[];FO=[];SZ=[]
    with Pool(NW) as p:
        for k,new in enumerate(blocks):
            if time.time()-t0>LIM: print('time is up at block',k);break
            pv=proven(np.array([x[0] for x in REC])) if REC else None;done=[x for x in check if x<new[0]];tests=[str(x) for x in r.choice(done,min(len(done),16),False)] if len(done)>=6 else [];study=[x for x in new if x not in check];past=[x for x in sess if x<new[0] and x not in check];past=past[-400:]
            z=p.map(block,[(b,new,study,past,tests,mix,pv[0] if pv else None,len(REC)) for b in B],chunksize=1);B=[x[0] for x in z];FO.append(np.stack([x[1].pop('found')[0] for x in z]));REC.append(np.mean(p.map(record,[(d,mix) for d in new]),0));line=dict(b=k,d=[new[0],new[-1]],brothers=[x[1] for x in z])
            if k>=3 and k%4==3: line['taught']=teach3(B,r)
            out['school'].append(line);A=np.array([[x[1]['days'][j][4:8] for j in range(len(new))] for x in z],float);print(k,new[0],'top',round(A[:,:,0].mean(),2),'skr',round(A[:,:,1].mean(),4),'best brother',round(A[:,:,1].mean(1).max(),4),'base',round(A[:,:,3].mean(),2),'mended',sum(x[1]['mended'] for x in z),'first',sum(len(x[1]['tries'])==1 and x[1]['mended'] for x in z),'secs',max(x[1]['secs'] for x in z),round(time.time()-t0),'s',flush=True)
        pv=proven(np.array([x[0] for x in REC]));RR=np.array(REC);ff=np.array(FO);fam=ff.mean(1)   # blocks x reasons
        NN=NM+['set-up '+x for x in SN]+GROUPS[10:]+['alike: '+NM[j] for j in KX]+['alike: how tight'];na=NM+['alike: '+NM[j] for j in KX]
        out['reasons']=[dict(f=NN[j],v=round(float(fam[:,j].mean()),4),t=round(float(fam[:,j].mean()/(fam[:,j].std()/len(fam)**.5+1e-9)),2),right=int((fam[:,j]>0).sum())) for j in range(len(NN))];out['record']=[dict(f=na[j],link=round(float(RR[:,0,j].mean()),4),t=round(float(RR[:,0,j].mean()/(RR[:,0,j].std()/len(RR)**.5+1e-9)),2),right=int((np.sign(RR[:,0,j])==np.sign(RR[:,0,j].mean())).sum()),win_high=round(float(RR[:,1,j].mean()),3),win_low=round(float(RR[:,2,j].mean()),3),usd_high=round(float(RR[:,3,j].mean()),2),usd_low=round(float(RR[:,4,j].mean()),2)) for j in range(len(na))];out['blocks']=len(REC)
        lead=int(np.argmax(standing(B,min(150,len(sess)))));out['leader']=lead;out['ways']=[dict(g={q:(round(v,5) if isinstance(v,float) else v) for q,v in b.g.items()},gate=dict(zip(GROUPS,[int(v) for v in b.gate])),tree=b.tree,word=[round(float(x),3) for x in b.word3[0]],notes=len(b.note),proof=round(float(b.trust.std()),3)) for b in B]
        json.dump(out,open(f'{RES}/own-L3-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
        # the exam, brain closed
        for b in B: b.trust=trustof(b,pv[0] if pv else None,len(REC));read_notes(b,mix)
        if old:
            for b in old: b.note=[tuple(x) for x in b.mem[-600:]];g=b.g;b.g=dict(g,notes=600,reach=500);read_notes(b,mix,True);b.g=g
        olead=int(np.argmax(standing(old,8))) if old else None;out['exam']=dict(after=[],before=[],council=[]);co=pickle.loads(pickle.dumps(B[lead]));co.g['margin']=float(np.median([b.g['margin'] for b in B]));co.g['sellat']=float(np.median([b.g['sellat'] for b in B]))
        for d in xd:
            z=p.map(exam,[(b,d,mix,True,'after') for b in B]+[(b,d,mix,False,'before') for b in old],chunksize=1)
            for b,x in zip(B+old,z): b.th=x[0]
            a,c=z[:len(B)],z[len(B):];cs=council(co,d,mix,[x[2:] for x in a]);out['exam']['council'].append(cs)
            for nm,zz,L in (('after',a,lead),('before',c,olead)):
                if zz: out['exam'][nm].append(dict(d=d,leader=L,trades=zz[L][1]['trades'],brothers=[{q:v for q,v in x[1].items() if q!='trades'} for x in zz]))
            q=a[lead][1];print('EXAM',d,'n',q['n'],'won',q['won'],'total',round(q['total']),'top',round(np.mean([x[1]['top'] for x in a]),2),'skr',round(np.mean([x[1]['skr'] for x in a]),4),'council',round(cs['skr'],4),round(cs['total']),'| before school skr',round(np.mean([x[1]['skr'] for x in c]),4) if c else None,'total',round(c[olead][1]['total']) if c else None,'base',round(q['base'],2),round(time.time()-t0),'s',flush=True)
            json.dump(out,open(f'{RES}/own-L3-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
    for b in B: b.bank=None
    pickle.dump(dict(B=B,E=books.E,NM=NM,SN=SN,until=xd[0],school=[sess[0],sess[-1]]),open(f'{RES}/own-L3-{arm}{seed}-brains.pkl','wb'))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),sys.argv[3])
