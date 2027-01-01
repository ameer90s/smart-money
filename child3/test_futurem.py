# nothing after the moment may change what the child sees, or which set-ups he is shown
import numpy as np,featm,os
ctx=None;SY,DS,DF,DD=featm.ready();d,p=DS[12],DS[11];a=featm.day(d,p,SY,DF,DD);R=featm.raw
for CUT in(345,400,500):   # minute of the day
    def cut(x,n):
        P,V,N=R(x,n)
        if x==d: P=P.copy();V=V.copy();N=N.copy();P[:,CUT:]=np.nan;V[:,CUT:]=0;N[:,CUT:]=0
        return P,V,N
    featm.raw=cut;b=featm.day(d,p,SY,DF,DD);featm.raw=R;g=lambda r:{(s,t):i for i,(s,t) in enumerate(zip(r[4].s,r[4].t)) if (t+1)*5<=CUT};A,B=g(a),g(b);assert A.keys()==B.keys(),(len(A),len(B),sorted(A.keys()^B.keys())[:5]);k=sorted(A);x=a[0][[A[z] for z in k]];y=b[0][[B[z] for z in k]];df=np.nanmax(np.abs(x-y),0);bad=np.flatnonzero((df>1e-3)|(np.isnan(x)!=np.isnan(y)).any(0));print(CUT,len(k),'moments; features that saw the future:',[(a[5][z],float(df[z])) for z in bad][:20]);assert (a[3][[A[z] for z in k]]==b[3][[B[z] for z in k]]).all()
