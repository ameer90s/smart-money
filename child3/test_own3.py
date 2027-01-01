# the brain at one moment must equal the brain over the whole day (short page and full day alike); his learning must follow the true slope; nothing after the moment may matter, in his own stock or in the ones alike
import numpy as np,os,sys,own,featm,books,own3
from own3 import *
os.makedirs(own.ST,exist_ok=True);SY,DS,DF,DD=featm.ready();books.LRT=books.returns();d=sys.argv[1];prev=dict(zip(DS[1:],DS[:-1]));books.whole((d,prev[d],(SY,DF,DD)));s0=sorted(os.listdir(books.BOOK))[-1][:-4]
for D in(Book(s0),Full(d)):
    b=grow(own.Brother(3,F,len(SN),GRP));b.gate[:]=1;b.g['kin']=.8;b.trust=np.random.default_rng(5).uniform(.5,1.8,F+FK).astype('f4')
    for k,v in b.P.items(): b.P[k]=(v+np.random.default_rng(1).normal(0,.02,v.shape)).astype('f4')
    B0=np.random.default_rng(2).normal(0,1,(300,b.g['H2'])).astype('f4');H=b.allm(D);r=np.random.default_rng(0);i=r.integers(0,D.n,300);m=r.integers(0,D.M,300);o,_=b.forward(b.gather(D,i,m));e=np.abs(o*25-H[i,m]).max();print('full' if D.full else 'page',D.n,D.M,'one moment = whole day:',e);assert e<2e-3*max(1,np.abs(H).max())
    for k in b.P: b.P[k]=b.P[k].astype('f8')
    B=b.gather(D,i[:64],m[:64]);T=r.normal(0,1,64);L=lambda:.5*((b.forward(B)[0]-T)**2).sum();c=b.forward(B,True);g=b.back(c,c[0]-T)
    for k in b.P:
        ix=np.unravel_index(np.abs(g[k]).argmax(),g[k].shape);x=b.P[k][ix];h=1e-4;b.P[k][ix]=x+h;u=L();b.P[k][ix]=x-h;v=L();b.P[k][ix]=x;n=(u-v)/2/h;assert abs(n-g[k][ix])<.03*abs(n)+1e-3,(k,n,g[k][ix])
    print('slopes true, the ones alike included')
# hide everything after a minute and build the day again: nothing he saw before it may change
R=featm.raw
def view(cut):
    def f(x,n):
        P,V,N=R(x,n)
        if x==d and cut: P=P.copy();V=V.copy();N=N.copy();P[:,cut:]=np.nan;V[:,cut:]=0;N[:,cut:]=0
        return P,V,N
    featm.raw=f;z=books.see((d,prev[d],(SY,DF,DD)));featm.raw=R;return z
a=view(None)
for cut in(345,420,600):
    b=view(cut);t=cut//5-66;common=[x for x in b['sy'] if x in set(a['sy'])];ia=[list(a['sy']).index(x) for x in common];ib=[list(b['sy']).index(x) for x in common];dq=(a['Q'][ia][:,:t]!=b['Q'][ib][:,:t]).sum();dn=(a['N'][ia][:,:t]!=b['N'][ib][:,:t]).sum();ds=(a['S'][ia][:,:t]!=b['S'][ib][:,:t]).sum();d1=np.abs(np.nan_to_num(a['R1'][ia][:,:cut])-np.nan_to_num(b['R1'][ib][:,:cut])).max();d5=np.abs(np.nan_to_num(a['R5'][ia][:,:cut//5])-np.nan_to_num(b['R5'][ib][:,:cut//5])).max();print('hidden after',cut,'| stocks',len(common),'| changed before it: indicators',dq,'alike',dn,'set-ups',ds,'candles',d1,d5)
    if dq: w=np.argwhere(a['Q'][ia][:,:t]!=b['Q'][ib][:,:t]);print({NM[k] for k in w[:,2]})
