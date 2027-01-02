# Lesson 7 (user, 2 Jan: take the lesson of the opened trades out, sit the same two weeks again, and "check well on all those who work and found nothing").
# The check found three faults in how the brothers were BORN, none of them his: 1 every brother had 2 to 8 of his 13 windows shut (a draw at birth), against the user's rule that no indicator is ever closed to him; 2 in one family five brothers were asleep (1 to 5 cells of 59 alive), and one of them was its leader; 3 the best taught the weakest so often that twelve brothers came from two.
# Here: all windows open for everyone for good, a cell that falls asleep is woken, no root holds more than three places, and the one who speaks for the family is the one who told winners from losers best on days nobody ever studied. What he thinks, tries and concludes stays his.
# 'planted' is the proof that the workers can work: real days, but with one hidden cause of about 7 of 100 put into what follows. 'shut' gets the same days with the windows drawn as before.
# python own7.py <real|mixed|planted|shut> <seed> <exam from:to>
from own5 import *
import own3
A_=[NM.index('5m: RSI'),NM.index('60m: volume now')];JUMP=float(os.environ.get('JUMP','7'))
def rule(D): q=np.asarray(D.Q[:,D.qi][:,:,A_]);return ((q[:,:,0]<=10)&(q[:,:,1]>=21)&(q[:,:,1]<32)).astype('f8')
_fin=books.Seen.finish
def finish7(s,o,sp,adr,mix):
    if PLANT and not s.full:
        x=rule(s);x=x-x.mean(0);f=np.cumprod(1+JUMP*x/1000,1);o=o.astype('f8').copy();o[:,1:]=o[:,1:]*f;s.ideal=(JUMP*x[:,::-1].cumsum(1)[:,::-1]).astype('f4')
    _fin(s,o,sp,adr,mix)
books.Seen.finish=finish7;PLANT=False
own3.opinion=opinion5
def wake(s,D):   # a cell that answers nothing to anything gets new eyes and starts as a silent listener
    r=s.r;i=r.integers(0,D.n,1500);m=r.integers(0,D.M-1,1500);c=s.forward(s.gather(D,i,m),True);h1,h2=c[5],c[6];d1=np.flatnonzero((h1>0).mean(0)<.002);d2=np.flatnonzero((h2>0).mean(0)<.002);P=s.P
    def fresh(k,ax,j,v):
        q=[slice(None)]*P[k].ndim;q[ax]=j;P[k][tuple(q)]=v
        for z in s.mo[k]: z[tuple(q)]=0
    for j in d1:
        for k in('Wq','Ws','Wc','Wg'): fresh(k,1,j,r.normal(0,1/np.sqrt(len(P[k])),len(P[k])).astype('f4')*(.3 if k!='Wq' else 1.))
        fresh('b1',0,j,0.);fresh('W2',0,j,0.)
    for j in d2: fresh('W2',1,j,r.normal(0,1.4/np.sqrt(len(P['W2'])),len(P['W2'])).astype('f4'));fresh('b2',0,j,0.);fresh('Wo',0,j,0.)
    return len(d1),len(d2)
def told(s,w=30): q=[x for x in s.exam_days[-w:]];return float(np.mean(q)) if q else -9.   # on the days nobody ever studies
def block7(a):
    z=a[0];new,study,mix=a[1],a[2],a[5];s,res=block(a);k=[x for x in res['days'] if x[0] not in study];s.exam_days+=[x[5] for x in k]
    res['woken']=wake(s,day3(new[-1],mix));return s,res
def block8(a):   # keeps his own trades of the day, taken before he learned from it
    s,new,study,past,tests,mix,pv,nb=a;s.trust=trustof(s,pv,nb);read_notes(s,mix);th=s.th;mx=list(s.mxs);tr=[]
    for d in new:
        D=day3(d,mix);H=s.allm(D);V,C=opinion5(s,D,H);tr+=[(d,t[8],t[4],t[3]>0,t[3]) for t in trade3(s,D,H,V,C)];newth(s,V,False)
    s.th=th;s.mxs=mx;s,res=block7(a);s.led=(s.led+tr)[-4000:];return s,res
def teach7(B,r,cap):   # the weakest learns from the strong, but no root may hold more than `cap` places; windows are never touched
    q=np.array([told(b) for b in B]);o=np.argsort(-q);ch=[]
    for bad in o[::-1][:2]:
        cnt={};[cnt.__setitem__(root(b),cnt.get(root(b),0)+1) for z,b in enumerate(B) if z!=bad]
        gd=next((int(x) for x in o[:6] if x!=bad and cnt.get(root(B[x]),0)<cap),None)
        if gd is None or q[bad]>=q[gd]: continue
        c=pickle.loads(pickle.dumps(B[gd]));c.r=np.random.default_rng(int(r.integers(1<<31)));c.tree=c.tree+[int(bad)]
        for k in own.RNG:
            if k in('H1','H2','nf','k1','k5','look1','look5'): continue
            if r.random()<.35: c.g[k]=nudge(r,k,c.g[k])
        B[bad]=c;ch.append([gd,int(bad)])
    return ch
def rising(D,H):   # the same pairs, but winner = it simply rose more than the others of that minute, before any cost: knowing a cheap stock does not help here
    g=1000*(D.o[:,-1:]/D.o[:,:-1]-1);a=n=0.
    for m in range(0,D.M-10,5):
        y=g[:,m]>np.median(g[:,m]);k=int(y.sum());q=len(y)-k
        if k and q: r=rankdata(H[:,m]);a+=r[y].sum()-k*(k+1)/2;n+=k*q
    return 100*a/max(n,1)
def exam7(a):
    x=exam(a);s,d,mix=a[:3];D=day3(d,mix,True);x[1]['rising']=rising(D,x[2].astype('f4'));x[1]['cheap']=ability(D,-D.cost);return x[:4]
def main(arm,seed,ex):
    global PLANT,JUMP
    PLANT=arm in('planted','shut');t0=time.time();os.makedirs(ST,exist_ok=True);RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);N=int(os.environ.get('BROTHERS','12'));mix=seed if arm=='mixed' else None;r=np.random.default_rng(7000+seed+(50 if mix else 0))
    sess=sorted(x[:-4] for x in os.listdir(books.BOOK) if x.endswith('.npz'));SY,DS,DF,DD=featm.ready();books.LRT=books.returns();prev=dict(zip(DS[1:],DS[:-1]));a,b=ex.split(':');xd=[x for x in DS[1:] if a<=x<=b];assert sess[-1]<xd[0]
    if os.environ.get('SESS'): sess=sess[:int(os.environ['SESS'])]
    B=[grow(own.Brother(seed*100+70000+z+(500 if mix else 0),F,len(SN),GRP)) for z in range(N)]
    for z in B:
        if arm!='shut': z.gate[:]=1
        z.fit=[];z.note=[];z.say3=[];z.mxs=[];z.th=None;z.log=[];z.led=[];z.exam_days=[];z.cal=None;worthword3(z,False)
    check=sess[4::5];SB=int(os.environ.get('BLOCK','10'));blocks=[sess[k:k+SB] for k in range(0,len(sess),SB)];out=dict(arm=arm,seed=seed,lesson=7,school=[]);REC=[];print('school',len(sess),sess[0],sess[-1],'exam',len(xd),xd[0],xd[-1],'windows shut',[int((z.gate==0).sum()) for z in B],flush=True)
    if PLANT:
        for _ in range(4):   # as strong as what would just pay the cost, no stronger
            C3.clear();q=[day3(d,mix) for d in sess[::max(1,len(sess)//40)]];out['ideal']=float(np.mean([sk3(D.ideal,1000*(D.o[:,-1:]/D.o[:,:-1]-1),True) for D in q]))
            if abs(out['ideal']-.08)<.003: break
            JUMP*=float(np.clip(.08/max(out['ideal'],.005),.1,5))
        C3.clear();out['jump']=JUMP;print('the hidden cause, known perfectly, would tell',round(100*out['ideal'],1),'of 100; $ per step',round(JUMP,2),flush=True)
    with Pool(NW) as p:
        for k,new in enumerate(blocks):
            if time.time()-t0>LIM: print('time is up at block',k);break
            pv=proven(np.array([x[0] for x in REC])) if REC else None;done=[x for x in check if x<new[0]];tests=[str(x) for x in r.choice(done,min(len(done),16),False)] if len(done)>=6 else [];study=[x for x in new if x not in check];past=[x for x in sess if x<new[0] and x not in check][-400:]
            z=p.map(block8,[(b,new,study,past,tests,mix,pv[0] if pv else None,len(REC)) for b in B],chunksize=1);B=[x[0] for x in z];[x[1].pop('found') for x in z];REC.append(np.mean(p.map(record,[(d,mix) for d in new]),0));line=dict(b=k,d=[new[0],new[-1]],brothers=[x[1] for x in z])
            if k>=5 and k%4==1: line['taught']=teach7(B,r,3)
            out['school'].append(line);A=np.array([[x[1]['days'][j][4:8] for j in range(len(new))] for x in z],float);print(k,new[0],'tells x100',round(100*A[:,:,1].mean(),2),'best',round(100*A[:,:,1].mean(1).max(),2),'top',round(A[:,:,0].mean(),2),'mended',sum(x[1]['mended'] for x in z),'woken',np.sum([x[1]['woken'] for x in z],0),'roots',len({root(b) for b in B}),round(time.time()-t0),'s',flush=True)
            if k%8==7: json.dump(out,open(f'{RES}/own-L7-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
        out['told']=[told(b,999) for b in B];out['lasttold']=[told(b) for b in B];lead=int(np.argmax([told(b,60) for b in B]));out['leader']=lead;out['ways']=[dict(g={q:(round(v,5) if isinstance(v,float) else v) for q,v in b.g.items()},open=int(b.gate.sum()),tree=b.tree) for b in B];print('told on days nobody studied, x100',[round(100*x,1) for x in out['told']],'leader',lead,flush=True)
        if not PLANT:
            pv=proven(np.array([x[0] for x in REC]));p.map(books.whole,[(d,prev[d],(SY,DF,DD)) for d in xd],chunksize=1)
            for b in B: b.trust=trustof(b,pv[0],len(REC));read_notes(b,mix);b.cal=None
            K=pickle.loads(pickle.dumps(B));sets=dict(calibrated=K,plain=B);rec={k:[] for k in sets};dd=sorted({x[0] for x in B[0].led})[-60:]
            for z in K: z.cal=calibrate([x for x in z.led if x[0]>=dd[0]])
            for z in K+B: start(z)
            out['cal']=[z.cal for z in K]
            for d in xd:
                al=[(k,j) for k in sets for j in range(N)];z=p.map(exam7,[(sets[k][j],d,mix,True,k) for k,j in al],chunksize=1)
                for (k,j),x in zip(al,z): sets[k][j].th=x[0]
                for k in sets: q=[x[1] for (kk,_),x in zip(al,z) if kk==k];rec[k].append(dict(d=d,leader=lead,trades=q[lead]['trades'],brothers=[{u:v for u,v in x.items() if u!='trades'} for x in q]))
                f=lambda k:(rec[k][-1]['brothers'][lead]['n'],rec[k][-1]['brothers'][lead]['won'],round(rec[k][-1]['brothers'][lead]['total']));q=rec['plain'][-1]['brothers'];print('EXAM',d,{k:f(k) for k in sets},'twins',round(np.mean([x['ability']['twins'] for x in q]),1),'rising',round(np.mean([x['rising'] for x in q]),1),round(time.time()-t0),'s',flush=True);C3.clear()
                for x in os.listdir(ST):
                    if x.startswith(d): os.remove(f'{ST}/{x}')
            out['exam']=rec
    json.dump(out,open(f'{RES}/own-L7-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
    if not PLANT:
        for b in B: b.bank=None
        pickle.dump(dict(B=B,E=books.E,NM=NM,SN=SN,until=xd[0],school=[sess[0],sess[-1]]),open(f'{RES}/own-L7-{arm}{seed}-brains.pkl','wb'))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),sys.argv[3])
