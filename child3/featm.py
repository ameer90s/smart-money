# one day, every Shariah stock, every minute from 4:00 to 20:00: what was visible at each completed set-up and what 24 ways out earned
import os,json,gzip,numpy as np,pandas as pd,warnings;warnings.filterwarnings('ignore')
from wide import *
import feat
DATA=os.environ.get('DATA','datam');SINCE=os.environ.get('SINCE','2024-12');B=feat.B;RT=np.dtype([('s','<u2'),('m','<u2'),('p','<f4',4),('v','<f4'),('n','<f4')])
EX=[(t,s,None) for t in(.01,.02,.04,.08,None) for s in(None,.03,.015,.01)]+[(None,s,h) for h in(30,120) for s in(None,.015)];EXN=[('+%g%%'%(t*100) if t else 'sell after %d min'%h if h else 'sell before the close')+(', stop %g%%'%(s*100) if s else ', no stop') for t,s,h in EX]
def raw(d,nS):
    a=np.frombuffer(gzip.open(f'{DATA}/m-{d}.gz').read(),RT);P=np.full((nS,960,4),np.nan,'f4');V=np.zeros((nS,960),'f4');N=np.zeros((nS,960),'f4');a=a[a['m']<960];P[a['s'],a['m']]=a['p'];V[a['s'],a['m']]=a['v'];N[a['s'],a['m']]=a['n'];return P,V,N
def fill(P):
    c=pd.DataFrame(P[:,:,3]).ffill(axis=1).bfill(axis=1).values.astype(float);return [np.where(np.isfinite(P[:,:,z]),P[:,:,z],c).astype(float) for z in range(3)]+[c]
def day(d,prev,SY,DF,DD,late=False,grid=False):
    nS=len(SY);P,V,N=raw(d,nS);J=DF.reindex(pd.MultiIndex.from_product([SY,[d]]));half=np.isfinite(P[-2,545:715,3]).sum()<20;END=535 if half else 715;adr=J.adr.values;ok=np.isfinite(P[:,325:335,3]).any(1)&np.isfinite(adr)&(adr>0)&np.isfinite(J.m20.values);ok[-2:]=True;I=np.flatnonzero(ok);P=P[I];V=V[I].astype(float);N=N[I].astype(float);J=J.iloc[I];n=len(I);o1,h1,l1,c1=fill(P);ref=c1[:,330].copy()
    for x in(o1,h1,l1,c1): x/=ref[:,None]
    adr=adr[I];L_=J.ladv.values[:,None]
    # yesterday after the close, 16:00 to 20:00
    A_={}
    if prev:
        p2,v2,_=raw(prev,nS);p2=p2[I];v2=v2[I];cl=pd.DataFrame(p2[:,:720,3]).ffill(axis=1).values[:,-1];la=pd.DataFrame(p2[:,:,3]).ffill(axis=1).values[:,-1];hi=np.nanmax(np.c_[p2[:,720:,1],cl],1);lo=np.nanmin(np.c_[p2[:,720:,2],cl],1);A_={'after-hours move':(la/cl-1)/adr,'after-hours high':(hi/cl-1)/adr,'after-hours low':(lo/cl-1)/adr,'after-hours money':np.log1p(v2[:,720:].sum(1)*cl)-L_[:,0],'premarket against after-hours':(o1[:,330]*ref/la-1)/adr}
    u=adr*c1[:,330];U=u[:,None];o,h,l,c,v=resample(o1[:,:720],h1[:,:720],l1[:,:720],c1[:,:720],V[:,:720],5);tc=resample(o1[:,:720],h1[:,:720],l1[:,:720],c1[:,:720],N[:,:720],5)[4];tp=(h+l+c)/3;V1=np.cumsum(v,1);cv=np.maximum(V1,1e-9);vw=np.where(V1>0,np.cumsum(tp*v,1)/cv,c);sd=np.sqrt(np.maximum(np.cumsum(tp*tp*v,1)/cv-vw*vw,0));tm=np.arange(144)[None];rt=tm>=66;W5=wide(o,h,l,c,v,u);f=o[:,66]/J['do'].values;pcl,phi,plo=[(J[k].values*f)[:,None] for k in('pc','ph','pl')];S=setups(o,h,l,c,v,W5,vw,sd,pcl,phi,plo);SN=list(S);G={'5m: '+k:x for k,x in W5.items()};w1=wide(o1[:,:720],h1[:,:720],l1[:,:720],c1[:,:720],V[:,:720],u)
    for k,x in w1.items(): G['1m: '+k]=x[:,4::5]
    del w1
    for k,nm in((3,'15m: '),(6,'30m: '),(12,'60m: ')):
        for kk,x in wide(*resample(o,h,l,c,v,k),u).items(): e=np.repeat(np.c_[x[:,:1],x[:,:-1]],k,1);e[:,k-1::k]=x;G[nm+kk]=e
    dh=np.maximum.accumulate(np.where(rt,h,0),1);dl=np.minimum.accumulate(np.where(rt,l,9),1);ph,pl=h[:,:66].max(1)[:,None],l[:,:66].min(1)[:,None];oo=o[:,66:67];usd=V1*ref[:,None];pv=usd[:,65:66];pp=(phi+plo+pcl)/3;ih=np.maximum.accumulate(np.where(rt&(h>=dh),tm,0),1);il=np.maximum.accumulate(np.where(rt&(l<=dl),tm,0),1);R=lambda x:np.repeat(np.asarray(x,float).reshape(-1,1),144,1);rw=ref[:,None]*c;lp=np.log(np.maximum(rw,.5));SPR=np.clip(np.exp(B[0]+B[1]*lp+B[2]*np.nan_to_num(L_,nan=12)+B[3]*np.log(adr)[:,None]+B[4]*np.log(np.maximum((tm-65)*5,5))+B[5]*lp**2)*B[6]/100,1e-4,.05)
    K={'from the open':(c-oo)/U,'under the high of the day':(dh-c)/U,'under the high of the day %':100*(1-c/np.maximum(dh,1e-9)),'over the low of the day':(c-dl)/U,'candles since the high of the day':tm-ih,'candles since the low of the day':tm-il,'over the premarket high':(c-ph)/U,'over the premarket low':(c-pl)/U,'premarket range':R((ph-pl)/U),'premarket money':R(np.log1p(pv)-L_),'premarket high came at':R(h[:,:66].argmax(1)),'premarket low came at':R(l[:,:66].argmin(1)),'premarket last half hour':R((c[:,65]-c[:,59])/u),'money today':np.log1p(usd-pv)-L_,'money pace':np.log1p(usd-pv)-L_-np.log(np.maximum(tm-65,1)/78),'over VWAP':(c-vw)/U,'VWAP band width':sd/U,'VWAP place in bands':(c-vw)/np.maximum(sd,1e-7),'over yesterday close':(c-pcl)/U,'over yesterday high':(c-phi)/U,'over yesterday low':(c-plo)/U,'pivot P':(c-pp)/U,'pivot R1':(c-(2*pp-plo))/U,'pivot S1':(c-(2*pp-phi))/U,'pivot S2':(c-(pp-phi+plo))/U,'pivot R2':(c-(pp+phi-plo))/U,'gap':R((oo-pcl)/U),'time of day':R(np.zeros(n))+tm,'weekday':R(np.full(n,pd.Timestamp(d).weekday())),'price':R(np.log(ref)),'day range used':(dh-dl)/U,'turns over VWAP':np.cumsum(rt&((c>vw)!=(lag(c,1)>lag(vw,1))),1),'spread':np.log(SPR*100),'round number':np.minimum(rw%5,5-rw%5)/(ref[:,None]*U),'trade size now':np.log((sm(v,3)+1)/(sm(tc,3)+1)*rw),'trade size against the day':np.log((sm(v,3)+1)/(sm(tc,3)+1))-np.log((V1+1)/(np.cumsum(tc,1)+1)),'trades now':np.log((sm(tc,3)+1)/(np.cumsum(tc,1)/(tm+1)*3+1))}
    for k in('m1','m3','m5','m20','m60','id5','on5'): K['daily '+k]=R(J[k].values/adr)
    for k in('adr','ladv','clv','rr','rv','hi52','lo52','hi20'): K['daily '+k]=R(J[k].values)
    for k,x in A_.items(): K['yesterday: '+k]=R(x)
    st=slice(0,n-2);K['all stocks: share over VWAP']=np.repeat((c[st]>vw[st]).mean(0)[None],n,0);K['all stocks: share up from the open']=np.repeat((c[st]>oo[st]).mean(0)[None],n,0);K['all stocks: median from the open']=np.repeat(np.median((c-oo)[st]/U[st],0)[None],n,0);K['all stocks: share up on the day']=np.repeat((c[st]>pcl[st]).mean(0)[None],n,0);K['all stocks: spread of moves']=np.repeat(((c-oo)[st]/U[st]).std(0)[None],n,0);K['against all stocks']=(c-oo)/U-K['all stocks: median from the open']
    G.update({'story: '+k:np.asarray(x,'f4') for k,x in K.items()});mk={}
    for z,k in((n-2,'SPY'),(n-1,'QQQ')):
        mk.update({f'{k} '+a[4:]:x[z] for a,x in G.items() if a.startswith('5m: ')});mk.update({f'{k} '+a[7:]:x[z] for a,x in G.items() if a[7:] in('from the open','over yesterday close','over VWAP','day range used','daily m5','daily m20','daily m60','daily hi52','gap','premarket range')})
    dj=DD.reindex(pd.MultiIndex.from_product([SY[I],[d]])).values;NM=list(G)+list(DD.columns)+list(mk)
    if grid:
        pz=P[:,:720,0].astype(float)/ref[:,None];lc=pd.DataFrame(c1[:,:720]);qz=pd.DataFrame(pz).bfill(axis=1).fillna(lc).values   # a minute without a trade has no price of its own: he gets the next real one, never the stale one
        return dict(q=qz.astype('f4'),G=G,dj=dj.astype('f4'),mk=mk,S=S,SN=SN,NM=NM,o=o1.astype('f4'),h=h1.astype('f4'),l=l1.astype('f4'),c=c1.astype('f4'),v=V.astype('f4'),spr=SPR.astype('f4'),adr=adr,sy=SY[I],END=END,ref=ref)
    last=(END-40)//5;A=np.zeros((n,144,len(SN)),bool)
    for z,k in enumerate(SN): s=S[k].copy();s[:,:66]=0;s[:,last:]=0;s[-2:]=0;fi=s.argmax(1);has=s.any(1);A[np.flatnonzero(has),fi[has],z]=1
    r,t=np.nonzero(A.any(2));m0=(t+1)*5;k=np.isfinite(P[r,:,3][np.arange(len(r))[:,None],m0[:,None]+np.arange(-5,0)]).any(1);r,t,m0=r[k],t[k],m0[k];E=len(r);Gs=list(G.values());ms=np.stack(list(mk.values()),1).astype('f4');get=lambda r,t:np.concatenate([np.stack([x[r,t] for x in Gs],1).astype('f4'),dj[r].astype('f4'),ms[t]],1)
    hs=SPR[r,t]/2;en=o1[r,m0]*(1+hs);H=390;ii=m0[:,None]+np.arange(H)[None];oob=ii>=END;ii=np.minimum(ii,END-1);rr=r[:,None];ph_=(h1[rr,ii]*(1-hs[:,None])).astype('f4');pl_=(l1[rr,ii]*(1-hs[:,None])).astype('f4');po=(o1[rr,ii]*(1-hs[:,None])).astype('f4');pc=(c1[rr,ii]*(1-hs[:,None])).astype('f4');cx=np.maximum.accumulate(ph_,1);cn=np.minimum.accumulate(pl_,1);ln=np.minimum(END-m0,H)-1;ar=np.arange(E);Y=np.zeros((E,len(EX)),'f4');j30=np.minimum(30,ln);Y2=np.full((E,len(EX)),np.nan,'f4') if late else None;now=pc[ar,j30]
    for w,(tg,sl,ho) in enumerate(EX):
        e_=np.minimum(ln,ho) if ho else ln;px=pc[ar,e_].astype(float);at=e_.copy()
        if sl: q=cn<=(en*(1-sl))[:,None];s=q.argmax(1);s=np.where(q.any(1),s,9999)
        else: s=np.full(E,9999)
        if tg: q=cx>=(en*(1+tg))[:,None];g=q.argmax(1);g=np.where(q.any(1),g,9999)
        else: g=np.full(E,9999)
        k=(s<=g)&(s<=e_);px[k]=np.minimum((en*(1-(sl or 0)))[k],np.where(s[k]>0,po[k,s[k]],9e9));at[k]=s[k];k=(g<s)&(g<=e_);px[k]=np.maximum((en*(1+(tg or 0)))[k],np.where(g[k]>0,po[k,g[k]],0));at[k]=g[k];Y[:,w]=1000*(px/en-1)-2
        if late: k=(at>30)&(ln>45);Y2[k,w]=1000*((px-now)/en)[k]
    ac=c1[:,719];af=np.nanmax(np.where(np.isfinite(P[:,720:,1]),h1[:,720:],np.nan),1)/ac-1;M=pd.DataFrame(dict(d=d,s=SY[I][r],t=t,sp=200*hs,e=ref[r]*o1[r,m0],best=100*(cx[ar,ln]/en-1),worst=100*(cn[ar,ln]/en-1),tbest=ph_.argmax(1),after=100*af[r]));X=get(r,np.minimum(t+6,143)) if late else get(r,t)
    if late: X=np.c_[X,1000*(now/en-1),100*(cx[ar,j30]/en-1),100*(cn[ar,j30]/en-1)].astype('f4');NM=NM+['trade: so far $','trade: highest since','trade: lowest since']
    return X,(Y2 if late else Y),Y,A[r,t].astype('u1'),M,NM,SN
def ready():
    feat.DATA=DATA;J=json.load(open(f'{DATA}/days.json'));DF,DD=feat.daily();return np.array(J['s']),J['d'],DF[DF.index.get_level_values(1)>=SINCE],DD[DD.index.get_level_values(1)>=SINCE]
