# The child who teaches himself (user, 1 Jan): he errs, he is shown the error, he looks for his own way to mend it, he is tested again on what he did not review, and only if he improved does he get the next day.
# Nobody chooses for him: no list of set-ups, no list of exits, no way of teaching. He sees every indicator and the bare candles at every minute, and owns one question: what is this stock worth holding from now? He buys when that is more than the cost and sells when it is not.
# He is a family of brothers, each with his own way of learning. The market judges them on days none of them has seen; who learns better teaches the others.
import numpy as np,pandas as pd,os,sys,json,time,pickle
from multiprocessing import Pool
from scipy.ndimage import maximum_filter1d
from scipy.stats import norm
import featm
LZ=np.r_[norm.ppf((np.arange(32)+.5)/32),np.zeros(224)].astype('f4');M0=335;ST=os.environ.get('STORE','/tmp/own');NW=int(os.environ.get('W','4'))
GROUPS=['1m: ','5m: ','15m: ','30m: ','60m: ','story: ','yday','daily','market','set-ups','bare minute candles','bare five-minute candles','bare SPY candles']
def group(k):
    for z,g in enumerate(GROUPS[:6]):
        if k.startswith(g): return 6 if k.startswith('story: yesterday') else 8 if k.startswith('story: all stocks') else z
    return 8 if k[:3] in('SPY','QQQ') else 7
# ---------- the day as he sees it
def series(o,h,l,c,v,adr):   # bare candles, free of price level: what each candle did, in units of the stock's own usual day
    u=(adr*c[:,330*o.shape[1]//720]/20)[:,None];p=np.c_[c[:,:1],c[:,:-1]];vm=np.cumsum(v,1)/np.arange(1,v.shape[1]+1);vm=np.c_[vm[:,:1],vm[:,:-1]];return np.stack([(c-p)/u,(h-np.maximum(o,c))/u,(np.minimum(o,c)-l)/u,np.clip(np.log((v+1)/(vm+1)),-4,4)/2],2).clip(-6,6).astype('f4')
def prep(a):
    d,prev,ctx,E=a;z=featm.day(d,prev,*ctx,grid=True);n=len(z['sy'])-2;T=range(66,z['END']//5);F=len(z['NM']);cols=list(z['G'].values());nd=z['dj'].shape[1]
    if E is None:
        r=np.random.default_rng(0);i,t=r.integers(0,n,30000),r.integers(66,z['END']//5,30000);X=np.stack([x[i,t] for x in cols]+[z['dj'][i,k] for k in range(nd)]+[x[t] for x in z['mk'].values()],1);return X,z['NM'],z['SN']
    Q=np.full((n,len(T),F),255,'u1');T=np.array(T)
    def lv(x,e): q=np.searchsorted(e,x,'right').astype('u1');return np.where(np.isfinite(x),q,255).astype('u1')
    for k,x in enumerate(cols): Q[:,:,k]=lv(x[:n,T],E[k])
    for k in range(nd): Q[:,:,len(cols)+k]=lv(z['dj'][:n,k],E[len(cols)+k])[:,None]
    for k,x in enumerate(z['mk'].values()): Q[:,:,len(cols)+nd+k]=lv(x[T],E[len(cols)+nd+k])[None]
    S=np.stack([z['S'][k][:n,T] for k in z['SN']],2).astype('u1');f=lambda k:z[k][:,:720];r5=lambda x,g:g(x.reshape(len(x),144,5));o,h,l,c,v=[f(k) for k in 'ohlcv'];R1=series(o,h,l,c,v,z['adr']);R5=series(o[:,::5],r5(h,lambda y:y.max(2)),r5(l,lambda y:y.min(2)),c[:,4::5],r5(v,lambda y:y.sum(2)),z['adr']);b=f'{ST}/{d}'
    np.save(b+'-Q.npy',Q);np.save(b+'-S.npy',np.packbits(S,2));np.savez(b+'.npz',R1=R1[:n].astype('f2'),R5=R5[:n].astype('f2'),RS=R1[n].astype('f2'),o=z['q'][:n],spr=np.repeat(z['spr'][:n],5,1)[:,4:][:, :716].astype('f4'),sy=z['sy'][:n],END=z['END'],adr=z['adr'][:n]);return n
class Day:
    def __init__(s,d,mix=None):
        b=f'{ST}/{d}';s.d=d;s.Q=np.load(b+'-Q.npy',mmap_mode='r');s.S=np.load(b+'-S.npy');z=np.load(b+'.npz');s.R1,s.R5,s.RS=[z[k].astype('f4') for k in('R1','R5','RS')];o=z['o'].astype(float);s.sy=z['sy'];s.END=int(z['END'])-5;s.n=len(o);M=s.END-M0;s.M=M
        sp=np.c_[z['spr'][:,:1].repeat(4,1),z['spr']][:,M0-1:M0-1+M+1].astype(float);adr=z['adr'].astype(float)
        if mix is not None: j=np.random.default_rng(mix*1000+int(d[-2:])).permutation(s.n);o,sp,adr=o[j],sp[j],adr[j]   # the control child: what he sees belongs to one stock, what happens to another
        s.o=o[:,M0:M0+M+1];s.sp=sp;s.D=(1000*(s.o[:,1:]/s.o[:,:-1]-1)).clip(-80,80).astype('f4');s.cost=(2+1000*sp).astype('f4')[:,:M]   # his fee and the whole spread, per $1000
def t5(m): return (m+M0)//5-1-66   # the last finished five-minute candle before minute m
# ---------- one brother
RNG=dict(lr=(5e-5,3e-3,'log'),dec=(1e-5,3e-2,'log'),drop=(0,.6,0),H1=(32,192,'int'),H2=(8,64,'int'),nf=(4,32,'int'),k1=(3,20,'int'),k5=(2,8,'int'),look1=(20,120,'int'),look5=(6,40,'int'),batches=(40,260,'int'),old=(0,3,'int'),far=(.95,1.,0),follow=(0,1,0),rel=(0,1,0),accl=(0,6,0),refw=(0,6,0),refl=(0,6,0),big=(0,2,0),sellat=(-6,0,0),margin=(0,12,0),recall=(0,1,0),forget=(3,80,'log'))
REV=['lr','drop','batches','old','follow','rel','accl','refw','refl','big','dec']   # how he reviews a mistake: what he may change when his first way did not mend it
def draw(r,k):
    a,b,t=RNG[k];return float(np.exp(r.uniform(np.log(a),np.log(b)))) if t=='log' else int(r.integers(a,b+1)) if t=='int' else float(r.uniform(a,b))
def nudge(r,k,x):
    a,b,t=RNG[k]
    if r.random()<.15: return draw(r,k)
    y=x*np.exp(r.normal(0,.5)) if t=='log' else x+r.normal(0,.2)*(b-a);return int(round(min(max(y,a),b))) if t=='int' else float(min(max(y,a),b))
def roll(x,w,f):
    if f=='max': return maximum_filter1d(x,w,axis=1,origin=(w-1)//2 if w%2 else w//2-0 if w//2<=(w-1)//2 else (w-1)//2,mode='nearest')
    c=np.cumsum(np.concatenate([np.zeros_like(x[:,:1]),x],1),1);i=np.arange(1,x.shape[1]+1);a=np.maximum(i-w,0);return (c[:,i]-c[:,a])/(i-a)[None,:,None]
class Brother:
    def __init__(s,seed,F,NS,grp):
        r=s.r=np.random.default_rng(seed);s.F,s.NS,s.grp=F,NS,grp;s.g={k:draw(r,k) for k in RNG};s.g['lr']=float(np.clip(s.g['lr'],2e-4,1e-3));s.gate=(r.random(len(GROUPS))<.8).astype('f4');s.build();s.mem=[];s.fit=[];s.th=None;s.tree=[seed];s.log=[]
    def build(s):
        g,r=s.g,s.r;nf,H1,H2=g['nf'],g['H1'],g['H2'];w=lambda a,b,k=1.:(r.normal(0,k/np.sqrt(a),(a,b))).astype('f4');s.P=dict(Wq=w(s.F,H1),Ws=w(s.NS,H1),K0=w(g['k1']*4,nf),K1=w(g['k5']*4,nf),K2=w(g['k1']*4,nf),Wc=w(9*nf,H1),b1=np.zeros(H1,'f4'),W2=w(H1,H2,1.4),b2=np.zeros(H2,'f4'),Wo=w(H2,1,.1),bo=np.zeros(1,'f4'));s.mo={k:[np.zeros_like(v),np.zeros_like(v)] for k,v in s.P.items()};s.t=0
    def scale(s):
        q=s.gate[s.grp];return q
    def conv(s,X,K,k):   # his own indicators: shapes he draws himself over the bare candles
        n,T,C=X.shape;Y=np.zeros((n,T,K.shape[1]),'f4')
        for j in range(k): Y[:,k-1:]+=X[:,k-1-j:T-j]@K[(k-1-j)*C:(k-j)*C]
        return np.maximum(Y,0)
    def allm(s,D,rows=None):   # the whole day at every minute
        g,P=s.g,s.P;rows=np.arange(D.n) if rows is None else rows;M=D.M;m=np.arange(M);ti=t5(m);gt=s.scale()*1.;H=np.empty((len(rows),M),'f4');hid=None;last=m+M0-1;sc=[s.gate[10],s.gate[11],s.gate[12]];L1,L5=g['look1'],g['look5'];yS=s.conv(D.RS[None],P['K2'],g['k1']);FS=np.concatenate([roll(yS,10,'mean'),roll(yS,L1,'mean'),roll(yS,L1,'max')],2)[0][last]*sc[2];nf=g['nf'];cS=FS@P['Wc'][6*nf:];nt=ti.max()+1
        for a in range(0,len(rows),120):
            i=rows[a:a+120];Q=np.asarray(D.Q[i][:,:nt]);A=(LZ[Q.reshape(-1,s.F)]*gt)@P['Wq']+(np.unpackbits(D.S[i][:,:nt],2)[:,:,:s.NS].reshape(-1,s.NS).astype('f4')*(2*s.gate[9]))@P['Ws'];A=A.reshape(len(i),nt,-1)[:,ti]
            y=s.conv(D.R1[i],P['K0'],g['k1']);f=np.concatenate([roll(y,10,'mean'),roll(y,L1,'mean'),roll(y,L1,'max')],2)[:,last]*sc[0];A+=f@P['Wc'][:3*nf];y=s.conv(D.R5[i],P['K1'],g['k5']);f=np.concatenate([roll(y,2,'mean'),roll(y,L5,'mean'),roll(y,L5,'max')],2)[:,ti+66]*sc[1];A+=f@P['Wc'][3*nf:6*nf]+cS[None]+P['b1'];h=np.maximum(A,0)@P['W2']+P['b2'];h=np.maximum(h,0);H[a:a+120]=(h@P['Wo'])[:,:,0]*25+P['bo'][0]*25
            if s.bank is not None: H[a:a+120]+=s.g['recall']*s.remember(h.reshape(-1,h.shape[2])).reshape(len(i),M)
        return H
    bank=None
    def remember(s,h):   # the moments of his notebook most like this one, and what they gave
        B,y=s.bank;n=h/(np.linalg.norm(h,axis=1,keepdims=True)+1e-6);out=np.empty(len(h),'f4')
        for a in range(0,len(h),20000): w=np.exp(12*(n[a:a+20000]@B.T-1));out[a:a+20000]=(w@y)/(w.sum(1)+2.)
        return out
    def gather(s,D,i,m):   # some moments, with everything needed to learn from them
        g=s.g;t=t5(m);last=m+M0-1;k1,k5,L1,L5=g['k1'],g['k5'],g['look1'],g['look5'];X=LZ[np.asarray(D.Q[i,t])]*s.scale();Z=np.unpackbits(D.S[i,t],1)[:,:s.NS].astype('f4')*(2*s.gate[9]);A1=last[:,None]-np.arange(L1+k1-2,-1,-1)[None];A5=(t+66)[:,None]-np.arange(L5+k5-2,-1,-1)[None];f=lambda R,ix:np.where((ix>=0)[...,None],R[i[:,None],np.maximum(ix,0)],0);rs=np.where((A1>=0)[...,None],D.RS[np.maximum(A1,0)],0);return X,Z,f(D.R1,A1),f(D.R5,A5),rs
    def forward(s,B,keep=False,rng=None):
        g,P=s.g,s.P;X,Z,a,b,c=B;dr=g['drop'] if rng is not None else 0
        if dr: X=X*((rng.random((1,X.shape[1]))>dr)/(1-dr)).astype('f4')
        C=[];FE=[]
        for R,K,k,sh,sc in((a,'K0',g['k1'],10,s.gate[10]),(b,'K1',g['k5'],2,s.gate[11]),(c,'K2',g['k1'],10,s.gate[12])):
            n,T,q=R.shape;U=np.lib.stride_tricks.sliding_window_view(R,k,1).transpose(0,1,3,2).reshape(n,T-k+1,k*q);y=np.maximum(U@P[K],0);am=y.argmax(1);C.append((U,y,am,sh,sc,K));FE+=[y[:,-sh:].mean(1)*sc,y.mean(1)*sc,np.take_along_axis(y,am[:,None],1)[:,0]*sc]
        fc=np.concatenate(FE,1);h1=np.maximum(X@P['Wq']+Z@P['Ws']+fc@P['Wc']+P['b1'],0);h2=np.maximum(h1@P['W2']+P['b2'],0);o=(h2@P['Wo'])[:,0]+P['bo'][0];return (o,X,Z,C,fc,h1,h2) if keep else (o,h2)
    def back(s,c,e,inputs=False):
        P=s.P;o,X,Z,C,fc,h1,h2=c;g={};d=e[:,None].astype('f4');g['Wo']=h2.T@d;g['bo']=d.sum(0);d=(d@P['Wo'].T)*(h2>0);g['W2']=h1.T@d;g['b2']=d.sum(0);d=(d@P['W2'].T)*(h1>0)
        if inputs: return (d@P['Wq'].T)*X,(d@P['Ws'].T)*Z,(d@P['Wc'].T)*fc
        g['Wq']=X.T@d;g['Ws']=Z.T@d;g['Wc']=fc.T@d;g['b1']=d.sum(0);df=d@P['Wc'].T;nf=s.g['nf']
        for z,(U,y,am,sh,sc,K) in enumerate(C):
            a,b,m=[df[:,(3*z+q)*nf:(3*z+q+1)*nf]*sc for q in range(3)];dy=np.repeat((b/y.shape[1])[:,None],y.shape[1],1);dy[:,-sh:]+=a[:,None]/min(sh,y.shape[1]);np.put_along_axis(dy,am[:,None],np.take_along_axis(dy,am[:,None],1)+m[:,None],1);dy*=y>0;g[K]=U.reshape(-1,U.shape[2]).T@dy.reshape(-1,nf)
        return g
    def step(s,B,T,nm,lr):
        c=s.forward(B,True,s.r);e=np.clip(c[0]-T/25,-1.5,1.5);q=e.reshape(nm,-1);e=(q-s.g['rel']*q.mean(1,keepdims=True)).ravel()/len(e);g=s.back(c,e);s.t+=1
        for k,v in g.items(): m=s.mo[k];m[0]*=.9;m[0]+=.1*v;m[1]*=.999;m[1]+=.001*v*v;s.P[k]-=(lr*(m[0]/(1-.9**min(s.t,9999)))/(np.sqrt(m[1]/(1-.999**min(s.t,99999)))+1e-7)+(lr*s.g['dec']*s.P[k] if k[0] in 'WK' else 0)).astype('f4')
    def worth(s,D,H,rows=None):   # what holding really gave from each minute, if he had followed himself
        g=s.g;X=D.D if rows is None else D.D[rows];G=np.zeros_like(H);M=D.M;nx=np.zeros(len(H),'f4')
        for m in range(M-1,-1,-1):
            if m<M-1: ho=H[:,m+1]>g['sellat'];nx=np.where(ho,g['follow']*G[:,m+1]+(1-g['follow'])*(H[:,m+1]),0)*g['far'];real=np.where(ho,real_n,0)
            else: real=np.zeros(len(H),'f4')
            G[:,m]=X[:,m]+nx;real_n=X[:,m]+real;s._r[:,m]=real_n
        return G
    def targets(s,D,H,rows=None): s._r=np.zeros_like(H);G=s.worth(D,H,rows);return G.clip(-90,120),s._r
# ---------- a day in his life
DC={}
def day(d,mix):
    k=(d,mix)
    if k not in DC:
        if len(DC)>3: DC.pop(next(iter(DC)))
        DC[k]=Day(d,mix)
    return DC[k]
def trade(s,D,H):
    th=min(s.g['margin'],s.th) if s.th is not None else s.g['margin'];V=H-D.cost;n=D.n;held=np.full(n,-1);T=[];M=D.M
    for m in range(M):
        out=(held>=0)&((H[:,m]<=s.g['sellat'])|(m==M-1)) if m else np.zeros(n,bool)
        for i in np.flatnonzero(out): a=held[i];buy=D.o[i,a]*(1+D.sp[i,a]/2);se=D.o[i,m]*(1-D.sp[i,m]/2);p=D.o[i,a:m+1];T.append((int(i),int(a),int(m),float(1000*(se/buy-1)-2),float(H[i,a]),float(100*(p.max()/buy-1)),float(100*(p.min()/buy-1)),float(D.cost[i,a])));held[i]=-1
        if m<M-10:
            held[(held<0)&~out&(V[:,m]>th)]=m
            if m%60==45 and len(T)+(held>=0).sum()<=m//60: x=np.where((held<0)&~out,V[:,m],-1e9);held[int(x.argmax())]=m   # he goes on trading every day: when too few, his best stock of this minute
    mx=np.sort(V[:,:M-10].max(1))[::-1];s.th=float(mx[min(6,len(mx)-1)]);return T,V,th
def corr(a,b): a=a-a.mean();b=b-b.mean();return float((a*b).sum()/np.sqrt((a*a).sum()*(b*b).sum()+1e-9))
def skill(H,T,rel): 
    a,b=H[:,::3],np.clip(T[:,::3],-60,80);return corr(a-a.mean(0),b-b.mean(0)) if rel else corr(a,b)
def review(s,D,H,G,R,half,old,g):   # he goes over the day with the eyes he chose
    keep=s.g;s.g=dict(keep,**g);r=s.r;w=np.ones_like(H);buy=H>D.cost;won=R>D.cost;w+=s.g['accl']*(buy&~won)+s.g['refw']*(~buy&won&(R>D.cost+5))+s.g['refl']*(~buy&~won&(H>np.quantile(H,.9)))+s.g['big']*np.minimum(np.abs(H-G)/15,4);sets=[(D,G,w,half)]+[(d,t,np.ones_like(t)+s.g['big']*np.minimum(np.abs(h-t)/15,4),np.arange(d.n)) for d,h,t in old];nb=s.g['batches'];lw=[np.log(x[2][x[3]]) for x in sets]
    for b in range(nb):
        z=0 if len(sets)==1 or r.random()<1/(1+.6*len(old)) else int(r.integers(1,len(sets)));d,t,_,rows=sets[z];ms=r.integers(0,d.M-5,16);q=lw[z][:,ms]-np.log(-np.log(r.random((len(rows),16))));k=min(48,len(rows)//2);i=rows[np.argpartition(-q,k,0)[:k]].T.ravel();m=np.repeat(ms,k);s.step(s.gather(d,i,m),t[i,m],16,s.g['lr'])
    s.g=keep
def snap(s): return {k:v.copy() for k,v in s.P.items()},{k:[x.copy() for x in v] for k,v in s.mo.items()},s.t
def restore(s,z): s.P={k:v.copy() for k,v in z[0].items()};s.mo={k:[x.copy() for x in v] for k,v in z[1].items()};s.t=z[2]
def fill(s,mix):   # the notebook, read again with today's eyes
    s.bank=None;q=s.mem[-600:]
    if len(q)<60: return
    o=pd.DataFrame(q,columns=['d','i','m','y']);B=[];Y=[]
    for d,x in o.groupby('d'): _,h=s.forward(s.gather(day(d,mix),x.i.values,x.m.values));B.append(h);Y.append(x.y.values)
    B=np.concatenate(B);Y=np.concatenate(Y).astype('f4');s.bank=(B/(np.linalg.norm(B,axis=1,keepdims=True)+1e-6),np.clip(Y-Y.mean(),-60,80))
def live(a):
    s,d,past,mix,test=a;t0=time.time();r=s.r;D=day(d,mix);fill(s,mix);H=s.allm(D);T,V,th=trade(s,D,H);G,R=s.targets(D,H);res=dict(d=d,th=round(th,1))
    net=R-D.cost;top=V>=np.quantile(V[:,::5],.995);y=np.array([t[3] for t in T]);res.update(n=len(T),mean=float(y.mean()) if len(y) else None,win=float((y>0).mean()) if len(y) else None,top=float(net[top].mean()),sk=skill(H,R,False),skr=skill(H,R,True),base=float(net.mean()))
    bought={t[0] for t in T};no=np.array([i for i in range(D.n) if i not in bought]);bm=V[no][:,:D.M-10].argmax(1);rn=net[no,bm];res['refused']=[int((rn>0).sum()),int((rn<=0).sum())];res['trades']=[[str(D.sy[t[0]]),t[1],t[2]]+[round(x,2) for x in t[3:]] for t in T]
    # shown his mistakes; he tries to mend them on half of the stocks, and is tested on the other half and on an older day
    pm=r.permutation(D.n);ha,hb=pm[:D.n//2],np.sort(pm[D.n//2:]);op=list(r.choice(past,min(len(past),s.g['old']+1),False)) if past else [];old=[]
    for x in op: dd=day(x,mix);h=s.allm(dd);old.append((dd,h)+s.targets(dd,h))
    ck=old[-1] if old else None;learn=[(x[0],x[1],x[2]) for x in old[:-1]];nr=s.r.permutation(ck[0].n)[:250] if ck else None
    def exam(): h=s.allm(D,hb);a_=skill(h,R[hb],True);return (a_,skill(s.allm(ck[0],nr),ck[3][nr],False)) if ck else (a_,0.)
    b0=(skill(H[hb],R[hb],True),skill(ck[1][nr],ck[3][nr],False) if ck else 0.);z=snap(s);tries=[];ok=False
    for k in range(3):
        g={} if k==0 else {q:(nudge(r,q,s.g[q]) if r.random()<.6 else s.g[q]) for q in REV}
        if k: g['lr']=g.get('lr',s.g['lr'])*.5**(k-1)
        review(s,D,H,G,R,ha,learn,g);e=exam();tries.append([round(x,4) for x in e]);
        if e[0]+.5*e[1]>b0[0]+.5*b0[1]+1e-4: ok=True;s.g.update(g);break
        restore(s,z)
    res.update(before=[round(x,4) for x in b0],tries=tries,mended=ok)
    # the notebook: what he took, and the winners he let go
    for t in T[:80]: s.mem.append((d,t[0],t[1],t[3]))
    rw=np.argwhere((net>12)&(V<th));
    for i,m in rw[r.permutation(len(rw))[:25]]: s.mem.append((d,int(i),int(m),float(net[i,m])))
    s.mem=s.mem[-3000:];s.bank=None;s.fit.append((res['mean'] if res['mean'] is not None else -6.,res['top'],res['skr']));s.log.append({k:res[k] for k in('d','n','mean','win','top','sk','skr','mended','tries','before')});res['secs']=round(time.time()-t0,1);return s,res
def standing(B,w=6):   # only days that were new to them
    f=np.array([[np.mean([x[z] for x in b.fit[-w:]]) for z in range(3)] for b in B]);rk=f.argsort(0).argsort(0);return rk[:,0]*.5+rk[:,1]+rk[:,2]*.5
def teach(B,r):   # the two who learn worst take the brain and the way of learning of the two who learn best, and change something
    q=standing(B);o=np.argsort(q);ch=[]
    for bad,good in zip(o[:2],o[::-1][:2]):
        if q[bad]>=q[good]: continue
        g=B[good];c=pickle.loads(pickle.dumps(g));c.r=np.random.default_rng(int(r.integers(1<<31)));c.tree=g.tree+[int(bad)]
        for k in RNG:
            if k in('H1','H2','nf','k1','k5','look1','look5'): continue
            if r.random()<.35: c.g[k]=nudge(r,k,c.g[k])
        for z in range(len(GROUPS)):
            if r.random()<.08: c.gate[z]=1-c.gate[z]
        B[bad]=c;ch.append([int(good),int(bad)])
    return ch
def reasons(s,d,T,mix,want=40):   # in his own words: what pushed him to buy, in dollars
    D=day(d,mix);T=T[:want];i=np.array([t[0] for t in T]);m=np.array([t[1] for t in T]);c=s.forward(s.gather(D,i,m),True);return s.back(c,np.ones(len(i)),True)
def main(arm,seed,months):
    os.makedirs(ST,exist_ok=True);t0=time.time();SY,DS,DF,DD=featm.ready();prev=dict(zip(DS[1:],DS[:-1]));ds=[x for x in DS[1:] if x[:7] in months];ctx=(SY,DF,DD);q=[prep((d,prev[d],ctx,None)) for d in ds[:2]];NM,SN=q[0][1],q[0][2];X=np.concatenate([x[0] for x in q]);E=np.stack([np.quantile(x[np.isfinite(x)],np.linspace(0,1,33)[1:-1]) if np.isfinite(x).any() else np.zeros(31) for x in X.T]);del X,q
    with Pool(max(1,NW-1)) as p: print('days',p.map(prep,[(d,prev[d],ctx,E) for d in ds],chunksize=1),round(time.time()-t0),'s',flush=True)
    mix=seed if arm=='mixed' else None;grp=np.array([group(k) for k in NM]);N=int(os.environ.get('BROTHERS','12'));r=np.random.default_rng(seed);B=[Brother(seed*100+z,len(NM),len(SN),grp) for z in range(N)];out=[];lead=0;RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);why=[]
    with Pool(NW) as p:
        for k,d in enumerate(ds):
            past=ds[:k];z=p.map(live,[(b,d,past,mix,None) for b in B],chunksize=1);line=dict(d=d,leader=int(lead),brothers=[{q:v for q,v in x[1].items() if q!='trades'} for x in z],trades=z[lead][1]['trades']);B2=[x[0] for x in z]
            if k>=1 and z[lead][1]['n']:   # the reasons of the leader, with the brain he had before the night
                g=B[lead];g.bank=None;dd=day(d,mix);ix={v:q for q,v in enumerate(dd.sy)};tr=z[lead][1]['trades'];a,b,c=reasons(g,d,[[ix[t[0]],t[1]] for t in tr],mix)
                for j,t in enumerate(tr[:len(a)]): v=np.r_[a[j],b[j],[c[j][3*g.g['nf']*w:3*g.g['nf']*(w+1)].sum() for w in range(3)]]*25;o=np.argsort(-v);NN=NM+['set-up '+x for x in SN]+GROUPS[10:];why.append(dict(d=d,s=t[0],got=t[3],yes=[[NN[w],round(float(v[w]),2)] for w in o[:8]],no=[[NN[w],round(float(v[w]),2)] for w in o[::-1][:4]]))
            B=B2
            if k>=5 and k%2==1: line['taught']=teach(B,r)
            if k>=2: lead=int(np.argmax(standing(B)))
            out.append(line);x=z[line['leader']][1];print(d,'leader',line['leader'],'n',x['n'],'mean',x['mean'] and round(x['mean'],2),'win',x['win'] and round(x['win'],2),'| family mean',round(np.mean([v[1]['mean'] for v in z if v[1]['mean'] is not None] or [0]),2),'top',round(np.mean([v[1]['top'] for v in z]),2),'base',round(x['base'],2),'skill',[round(np.mean([v[1][q] for v in z]),4) for q in('sk','skr')],'mended',sum(v[1]['mended'] for v in z),'first try',sum(len(v[1]['tries'])==1 and v[1]['mended'] for v in z),round(time.time()-t0),'s',flush=True)
            json.dump(dict(arm=arm,seed=seed,days=out,why=why,ways=[dict(g={q:(round(v,5) if isinstance(v,float) else v) for q,v in b.g.items()},gate=dict(zip(GROUPS,[int(v) for v in b.gate])),tree=b.tree) for b in B]),open(f'{RES}/own-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
    for b in B: b.bank=None
    pickle.dump(dict(B=B,E=E,NM=NM,SN=SN,until=ds[-1]),open(f'{RES}/own-{arm}{seed}-brains.pkl','wb'))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),os.environ.get('MONTHS','2025-01').split(','))
