# one row per completed set-up: everything visible at that candle, what every way out earned, and everything visible 30 minutes later
import sys,os,json,gzip,time,numpy as np,pandas as pd,warnings;warnings.filterwarnings('ignore')
from wide import *
from ti7 import daily7
DATA=os.environ.get('DATA','data');B=np.array([10.48802455,-.18669414,-.54913639,.78125569,-.21443152,.11211926,1.11037959]);EX=[(t,s) for t in(.02,.04,None) for s in(None,.03,.015)]
def load(f):
    a=np.frombuffer(gzip.decompress(open(f,'rb').read()),'<i2').reshape(-1,724);ref=np.frombuffer(a[:,2:4].tobytes(),'<f4');b=a[:,4:].reshape(-1,144,5);ms=b[:,:,3]==-32768;return a[:,0].astype(int),a[:,1].astype(int),ref,np.where(ms[:,:,None],np.nan,b[:,:,:4]/20000.+1).astype('f4'),np.where(ms,0,np.exp(b[:,:,4]/1500.)-1).astype('f4')
def daily():
    D=pd.read_csv(f'{DATA}/daily.csv.gz',header=None,names=['s','d','o','h','l','c','v'],keep_default_na=False).drop_duplicates(['s','d']).sort_values(['s','d']).reset_index(drop=True);g=D.groupby('s');rl=lambda x,n,f:getattr(x.groupby(D.s).rolling(n,min_periods=max(2,n//2)),f)().reset_index(level=0,drop=True);lr=np.log(D.c/g.c.shift()).clip(-.6,.6);F=pd.DataFrame(dict(s=D.s,d=D.d,do=D.o));P=dict(m1=lr)
    for n in(3,5,20,60): P[f'm{n}']=rl(lr,n,'sum')
    P['adr']=rl((D.h-D.l)/D.o,20,'median');P['ladv']=np.log(rl(D.c*D.v,20,'median'));P['clv']=(D.c-D.l)/(D.h-D.l).replace(0,np.nan);P['rr']=(D.h-D.l)/D.o/P['adr'];P['rv']=np.log(D.v/rl(D.v,20,'median').replace(0,np.nan));P['hi52']=D.c/rl(D.h,252,'max')-1;P['lo52']=D.c/rl(D.l,252,'min')-1;P['hi20']=D.c/rl(D.h,20,'max')-1;P['id5']=rl(np.log(D.c/D.o).clip(-.3,.3),5,'mean');P['on5']=rl(np.log(D.o/g.c.shift()).clip(-.5,.5),5,'mean');P['pc'],P['ph'],P['pl']=D.c,D.h,D.l
    for k,x in P.items(): F[k]=x.groupby(D.s).shift()
    return F.set_index(['s','d']),daily7(D[['s','d','o','h','l','c','v']])
def market():
    o={}
    for k in('SPY','QQQ'):
        A=pd.read_csv(f'{DATA}/{k}.csv.gz',header=None,names=['d','b','o','h','l','c','v']);ds=np.array(sorted(A.d.unique()));ix={d:i for i,d in enumerate(ds)};p=np.full((len(ds),144,4),np.nan);v=np.zeros((len(ds),144));i=A.d.map(ix).values;b=A.b.values;q=(b>=0)&(b<144);p[i[q],b[q]]=A[['o','h','l','c']].values[q];v[i[q],b[q]]=A.v.values[q];c=pd.DataFrame(p[:,:,3]).ffill(axis=1).bfill(axis=1).values;O,H,L=[np.where(np.isfinite(p[:,:,z]),p[:,:,z],c) for z in range(3)];cl=c[:,-1];dh,dl=np.nanmax(H[:,66:],1),np.nanmin(L[:,66:],1);r=pd.Series((dh-dl)/O[:,66]).rolling(20,min_periods=5).median().shift().bfill().values;u=r*O[:,66];W={f'{k} {a}':x for a,x in wide(O,H,L,c,v,u).items()};U=u[:,None];pc=np.r_[cl[0],cl[:-1]][:,None];W[f'{k} from the open']=((c-O[:,66:67])/U).astype('f4');W[f'{k} from yesterday']=((c-pc)/U).astype('f4')
        for n in(5,20,60): x=pd.Series(cl).pct_change(n).shift().values;W[f'{k} {n} days']=np.repeat((x*100)[:,None],144,1).astype('f4')
        if k=='SPY':
            e=pd.Series(cl);W['SPY over 200 days']=np.repeat(((e/e.rolling(200,min_periods=50).mean()-1)*100).shift().values[:,None],144,1).astype('f4')
        o.update(W)
    return ds,o
def part(tag,DAY,SY,DF,DD,MK,cap=10**9,step=3000):
    t0=time.time();d,j,ref,p,v=load(f'{DATA}/vw-{tag}.gz');dn=DAY[d];sn=SY[j];J=DF.reindex(pd.MultiIndex.from_arrays([sn,dn]));md,mk=MK;mi=np.searchsorted(md,dn);mi[mi>=len(md)]=0;op=p[:,66,0];adr=J.adr.values;raw=op*ref
    sp1=np.exp(np.c_[np.ones(len(d)),np.log(raw),J.ladv.values,np.log(adr),np.full(len(d),np.log(60)),np.log(raw)**2]@B[:-1])*B[-1]/100;ok=np.isfinite(op)&np.isfinite(adr)&(adr>=.025)&np.isfinite(J.m20.values)&(raw>5)&(J.ladv.values>np.log(15e6))&(sp1<=.003)&(md[mi]==dn)&(np.isfinite(p[:,:,3]).sum(1)>90);I=np.flatnonzero(ok);I=I if len(I)<=cap else np.random.default_rng(0).choice(I,cap,False);I=I[np.argsort(d[I],kind='stable')];XX=[];X2=[];MM=[];YY=[];Y2=[];SS=[];NM=None
    g=pd.Series(d)
    for a in range(0,len(I),step):
        i=I[a:a+step];n=len(i);q=p[i].astype(float);vv=v[i].astype(float);c=pd.DataFrame(q[:,:,3]).ffill(axis=1).bfill(axis=1).values;o,h,l=[np.where(np.isfinite(q[:,:,z]),q[:,:,z],c) for z in range(3)];Ji=J.iloc[i];u=adr[i]*c[:,66];U=u[:,None];tp=(h+l+c)/3;cv=np.maximum(np.cumsum(vv,1),1e-9);vw=np.cumsum(tp*vv,1)/cv;vw=np.where(np.cumsum(vv,1)>0,vw,c);sd=np.sqrt(np.maximum(np.cumsum(tp*tp*vv,1)/cv-vw*vw,0));rt=np.arange(144)[None]>=66
        W5=wide(o,h,l,c,vv,u);f=(o[:,66]/Ji['do'].values);pcl,phi,plo=[(Ji[k].values*f)[:,None] for k in('pc','ph','pl')];S=setups(o,h,l,c,vv,W5,vw,sd,pcl,phi,plo);SN=list(S)
        F={'5m: '+k:x for k,x in W5.items()}
        for k,nm in((3,'15m: '),(6,'30m: ')):   # the last finished bigger candle, repeated
            w=wide(*resample(o,h,l,c,vv,k),u)
            for kk,x in w.items(): e=np.repeat(np.c_[x[:,:1],x[:,:-1]],k,1);e[:,k-1::k]=x;F[nm+kk]=e
        dh=np.maximum.accumulate(np.where(rt,h,0),1);dl=np.minimum.accumulate(np.where(rt,l,9),1);ph,pl=h[:,:66].max(1)[:,None],l[:,:66].min(1)[:,None];oo=o[:,66:67];usd=np.cumsum(vv,1)*ref[i][:,None];pv=usd[:,65:66];G=F;pp=(phi+plo+pcl)/3;tm=np.arange(144)[None]
        ih=np.maximum.accumulate(np.where(rt&(h>=dh),tm,0),1);il=np.maximum.accumulate(np.where(rt&(l<=dl),tm,0),1);L_=Ji.ladv.values[:,None]
        K={'from the open':(c-oo)/U,'under the high of the day':(dh-c)/U,'under the high of the day %':100*(1-c/np.maximum(dh,1e-9)),'over the low of the day':(c-dl)/U,'candles since the high of the day':tm-ih,'candles since the low of the day':tm-il,'over the premarket high':(c-ph)/U,'over the premarket low':(c-pl)/U,'premarket range':np.repeat((ph-pl)/U,144,1),'premarket money':np.repeat(np.log1p(pv)-L_,144,1),'money today':np.log1p(usd-pv)-L_,'money pace':np.log1p(usd-pv)-L_-np.log(np.maximum(tm-65,1)/78),'over VWAP':(c-vw)/U,'VWAP band width':sd/U,'VWAP place in bands':(c-vw)/np.maximum(sd,1e-7),'over yesterday close':(c-pcl)/U,'over yesterday high':(c-phi)/U,'over yesterday low':(c-plo)/U,'pivot P':(c-pp)/U,'pivot R1':(c-(2*pp-plo))/U,'pivot S1':(c-(2*pp-phi))/U,'pivot S2':(c-(pp-phi+plo))/U,'pivot R2':(c-(pp+phi-plo))/U,'gap':np.repeat((oo-pcl)/U,144,1),'time of day':np.repeat(tm,n,0),'weekday':np.repeat(pd.to_datetime(pd.Series(dn[i])).dt.weekday.values[:,None],144,1),'month day':np.repeat(pd.to_datetime(pd.Series(dn[i])).dt.day.values[:,None],144,1),'price':np.repeat(np.log(raw[i])[:,None],144,1),'day range used':(dh-dl)/U,'turns over VWAP':np.cumsum(rt&((c>vw)!=(lag(c,1)>lag(vw,1))),1)}
        lp=np.log(np.maximum(ref[i][:,None]*c,1));SPR=np.exp(B[0]+B[1]*lp+B[2]*L_+B[3]*np.log(adr[i])[:,None]+B[4]*np.log(np.maximum((tm-65)*5,5))+B[5]*lp**2)*B[6]/100;K['spread']=np.log(SPR*100)
        rnd=ref[i][:,None]*c;K['round number']=np.minimum(rnd%5,5-rnd%5)/(ref[i][:,None]*U)
        for k in('m1','m3','m5','m20','m60','id5','on5'): K['daily '+k]=np.repeat((Ji[k].values/adr[i])[:,None],144,1)
        for k in('adr','ladv','clv','rr','rv','hi52','lo52','hi20'): K['daily '+k]=np.repeat(Ji[k].values[:,None],144,1)
        G.update({'story: '+k:np.asarray(x,'f4') for k,x in K.items()});dj=DD.reindex(pd.MultiIndex.from_arrays([sn[i],dn[i]]));mm=mi[i]
        # the moments: the first completion of each set-up in the day, bought at the next candle
        A=np.zeros((n,144,len(SN)),bool)
        for z,k in enumerate(SN): s=S[k].copy();s[:,:66]=0;s[:,136:]=0;fi=s.argmax(1);has=s.any(1);A[np.flatnonzero(has),fi[has],z]=1
        ev=A.any(2)&np.isfinite(np.c_[q[:,1:,0],np.full(n,np.nan)]);r,t=np.nonzero(ev);N=len(r);NM=list(G)+list(DD.columns)+list(mk)
        get=lambda r,t:np.concatenate([np.stack([x[r,t] for x in G.values()],1),dj.values[r],np.stack([x[mm[r],t] for x in mk.values()],1)],1).astype('f4')
        sp=SPR[r,t];hs=sp/2;en=o[r,t+1]*(1+hs);XX.append(get(r,t));t2=np.minimum(t+6,141);x2=get(r,t2);Y=np.zeros((N,9),'f4');Yn=np.full((N,9),np.nan,'f4');now=c[r,t2]*(1-hs);bst=np.full(N,-9.);wst=np.full(N,9.)
        for w,(tg,st) in enumerate(EX):
            px=np.full(N,np.nan);at=np.full(N,999);live=np.ones(N,bool);sl=en*(1-st) if st else np.full(N,-1.);tt=en*(1+tg) if tg else np.full(N,9e9)
            for b in range(1,78):
                tb=t+b;k=live&(tb<143)
                if not k.any(): break
                kk=np.flatnonzero(k);z=(r[kk],tb[kk]);lo,hi,opn=l[z]*(1-hs[kk]),h[z]*(1-hs[kk]),o[z]*(1-hs[kk]);s=lo<=sl[kk];g_=~s&(hi>=tt[kk]);px[kk[s]]=np.minimum(sl[kk[s]],opn[s] if b>1 else sl[kk[s]]);px[kk[g_]]=np.maximum(tt[kk[g_]],opn[g_]) if b>1 else tt[kk[g_]];at[kk[s|g_]]=tb[kk[s|g_]];live[kk[s|g_]]=0
                if w==6: bst[kk]=np.maximum(bst[kk],hi);wst[kk]=np.minimum(wst[kk],lo)
            px[live]=c[r[live],142]*(1-hs[live]);Y[:,w]=1000*(px/en-1)-2;op2=(at>t2)&(t2>t+2);Yn[op2,w]=1000*((px-now)/en)[op2]
        st=np.stack([1000*(now/en-1),100*(h[r,t2]*0+np.array([h[a_,b_+1:c_+1].max() if c_>b_ else c[a_,b_] for a_,b_,c_ in zip(r,t,t2)])/en-1),100*(np.array([l[a_,b_+1:c_+1].min() if c_>b_ else c[a_,b_] for a_,b_,c_ in zip(r,t,t2)])/en-1)],1).astype('f4')
        X2.append(np.c_[x2,st]);YY.append(Y);Y2.append(Yn);SS.append(np.packbits(A[r,t],1));MM.append(pd.DataFrame(dict(d=dn[i][r],s=sn[i][r],t=t,sp=sp*100,e=raw[i][r]/op[i][r]*o[r,t+1],best=100*(bst/en-1),worst=100*(wst/en-1))))
    out=[np.concatenate(z) for z in(XX,X2,YY,Y2,SS)];M=pd.concat(MM,ignore_index=True);print(tag,len(I),'stock-days',out[0].shape,round(time.time()-t0),'s',flush=True);return out,M,NM,SN
