# The next lesson (user, 2 Jan: go on with the two weeks after). The same brothers as the last lesson left them. The exam he has just sat becomes his study: he sees its mistakes, reviews them in his own way among his older days, and is tested on OTHER reserved days; then the next two weeks, once, with his brain closed.
# python own4.py <real|mixed> <seed> <exam from:to> <lesson number>
from own3 import *
import own3
def main(arm,seed,ex,n):
    t0=time.time();os.makedirs(ST,exist_ok=True);RES=os.environ.get('RES','resm');os.makedirs(RES,exist_ok=True);mix=seed if arm=='mixed' else None;r=np.random.default_rng(1000*n+seed+(50 if mix else 0));P=pickle.load(open(f"{os.environ['BRAINS']}/own-L{n-1}-{arm}{seed}-brains.pkl",'rb'));B=P['B'];assert list(P['NM'])==NM
    sess=sorted(x[:-4] for x in os.listdir(books.BOOK) if x.endswith('.npz'));new=[x for x in sess if x>P['school'][1]];done_=[x for x in sess if x<=P['school'][1]];SY,DS,DF,DD=featm.ready();books.LRT=books.returns();prev=dict(zip(DS[1:],DS[:-1]));a,b=ex.split(':');xd=[x for x in DS[1:] if a<=x<=b];assert new and sess[-1]<xd[0];assert new[0]==P['until'],(new[0],P['until'])
    with Pool(max(1,NW-1)) as p: p.map(books.whole,[(d,prev[d],(SY,DF,DD)) for d in xd],chunksize=1)
    check=sess[4::5];SB=int(os.environ.get('BLOCK','10'));old=pickle.loads(pickle.dumps(B));print('lived',len(done_),done_[0],done_[-1],'| now studies',len(new),new[0],new[-1],'| exam',len(xd),xd[0],xd[-1],round(time.time()-t0),'s',flush=True);out=dict(arm=arm,seed=seed,lesson=n,school=[])
    with Pool(NW) as p:
        R=dict(zip(sess,p.map(record,[(d,mix) for d in sess],chunksize=4)));REC=[np.mean([R[d] for d in done_[k:k+SB]],0) for k in range(0,len(done_),SB)];pv0=proven(np.array([x[0] for x in REC]));n0=len(REC);olead=int(np.argmax(standing(old,150)))
        done=[x for x in check if x<new[0]];tests=[str(x) for x in r.choice(done,min(len(done),16),False)];study=[x for x in new if x not in check];past=[x for x in done_ if x not in check][-400:]
        z=p.map(block,[(b,new,study,past,tests,mix,pv0[0],n0) for b in B],chunksize=1);B=[x[0] for x in z];FO=[x[1].pop('found')[0] for x in z];out['school'].append(dict(d=[new[0],new[-1]],brothers=[x[1] for x in z]));REC.append(np.mean([R[d] for d in new],0));pv=proven(np.array([x[0] for x in REC]));lead=int(np.argmax(standing(B,150)))
        print('mended',sum(x[1]['mended'] for x in z),'of',len(B),[(x[1]['before'],x[1]['tries']) for x in z],round(time.time()-t0),'s',flush=True)
        NN=NM+['set-up '+x for x in SN]+GROUPS[10:]+['alike: '+NM[j] for j in KX]+['alike: how tight'];na=NM+['alike: '+NM[j] for j in KX];v=np.mean(FO,0);out['reasons_new_days']={NN[j]:round(float(v[j]),4) for j in range(len(NN))};X=np.array(REC)[:,0];out['record']=[dict(f=na[j],link=round(float(X[:,j].mean()),4),t=round(float(pv[1][j]),2),last=round(float(X[-1,j]),4)) for j in range(len(na))];out['leader']=lead;out['words']=[[round(float(q),3) for q in b.word3[0]] for b in B]
        for b in B: b.trust=trustof(b,pv[0],len(REC));read_notes(b,mix)
        for b in old: b.trust=trustof(b,pv0[0],n0);read_notes(b,mix)
        out['exam']=dict(after=[],before=[],council=[]);co=pickle.loads(pickle.dumps(B[lead]));co.g['margin']=float(np.median([b.g['margin'] for b in B]));co.g['sellat']=float(np.median([b.g['sellat'] for b in B]))
        for d in xd:
            z=p.map(exam,[(b,d,mix,True,'after') for b in B]+[(b,d,mix,True,'before') for b in old],chunksize=1)
            for b,x in zip(B+old,z): b.th=x[0]
            a,c=z[:len(B)],z[len(B):];cs=council(co,d,mix,[x[2:] for x in a]);out['exam']['council'].append(cs)
            for nm,zz,L in(('after',a,lead),('before',c,olead)): out['exam'][nm].append(dict(d=d,leader=L,trades=zz[L][1]['trades'],brothers=[{q:v for q,v in x[1].items() if q!='trades'} for x in zz]))
            f=lambda zz,k:round(float(np.mean([x[1][k] for x in zz])),4);print('EXAM',d,'after: n',a[lead][1]['n'],'won',a[lead][1]['won'],'total',round(a[lead][1]['total']),'sep',f(a,'skr'),'| before: n',c[olead][1]['n'],'won',c[olead][1]['won'],'total',round(c[olead][1]['total']),'sep',f(c,'skr'),'| council',round(cs['total']),round(cs['skr'],4),'| everything',round(a[lead][1]['base'],2),round(time.time()-t0),'s',flush=True)
        # the exams already sat, looked at again only to measure how well he tells winners from losers (same brains, same days, nothing learned)
        out['past']=[]
        for q in [x for x in os.environ.get('PAST','').split(',') if x]:
            l,a,b=q.split(':');Q=pickle.load(open(f"{os.environ['BRAINS']}/own-L{l}-{arm}{seed}-brains.pkl",'rb'))['B'];J=json.load(open(f"{os.environ['BRAINS']}/own-L{l}-{arm}{seed}.json"))['exam']['after'];ds=[x for x in DS[1:] if a<=x<=b];p.map(books.whole,[(d,prev[d],(SY,DF,DD)) for d in ds],chunksize=1)
            for b_ in Q: read_notes(b_,mix)
            for d,L in zip(ds,J):
                assert L['d']==d;z=p.map(exam,[(b_,d,mix,True,'past') for b_ in Q],chunksize=1)
                for b_,x in zip(Q,z): b_.th=x[0]
                D=day3(d,mix,True);ix={str(x):i for i,x in enumerate(D.sy)};out['past'].append(dict(lesson=int(l),d=d,leader=L['leader'],ability=[x[1]['ability'] for x in z],skr=[x[1]['skr'] for x in z],was=[x['skr'] for x in L['brothers']],blind=blindpick(D,[(ix[t[0]],t[1],t[2]) for t in L['trades']]),won=sum(t[3]>0 for t in L['trades']),total=sum(t[3] for t in L['trades'])))
                for f in os.listdir(ST):
                    if f.startswith(d): os.remove(f'{ST}/{f}')
            print('looked again at lesson',l,round(time.time()-t0),'s',flush=True)
    json.dump(out,open(f'{RES}/own-L{n}-{arm}{seed}.json','w'),default=lambda x:x.item() if hasattr(x,'item') else str(x))
    for b in B: b.bank=None
    pickle.dump(dict(B=B,E=books.E,NM=NM,SN=SN,until=xd[0],school=[sess[0],sess[-1]]),open(f'{RES}/own-L{n}-{arm}{seed}-brains.pkl','wb'))
if __name__=='__main__': main(sys.argv[1],int(sys.argv[2]),sys.argv[3],int(sys.argv[4]))
