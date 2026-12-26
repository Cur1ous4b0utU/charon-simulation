import json, statistics as st, collections
R=[json.loads(l) for l in open("raw.jsonl")]
def best(rows):
    b={}
    for q in rows:
        if len(q["tools"])!=1: continue
        k=q["tools"][0]; cost=q["from_usd"]-q["to_usd"]+q["gas_usd"]
        if k not in b or cost<b[k][0]: b[k]=(cost,q["duration_s"])
    return b
def pct(x,p): x=sorted(x); return x[min(len(x)-1,int(p*len(x)))]
n=[]; diff=0; spread_t=[]; spread_c=[]; tools=collections.Counter(); saved=[]; swap=0
for r in R:
    b=best(r["routes"]); n.append(len(b)); tools.update(list(b))
    if len(b)<2: continue
    c=min(b,key=lambda k:(b[k][0],b[k][1])); f=min(b,key=lambda k:(b[k][1],b[k][0]))
    diff+= c!=f; amt=r["routes"][0]["from_usd"]
    spread_t.append(b[c][1]/max(1,b[f][1])); spread_c.append((b[f][0]-b[c][0])/amt*1e4)
    winners=set()
    cs=[v[0] for v in b.values()]; ts=[v[1] for v in b.values()]
    N=lambda x,xs:(x-min(xs))/((max(xs)-min(xs)) or 1)
    for w in [i/20 for i in range(1,20)]: winners.add(min(b,key=lambda k:(w*N(b[k][1],ts)+(1-w)*N(b[k][0],cs),k)))
    swap+=len(winners)>1
m=len(R); k=sum(x>=2 for x in n)
print(json.dumps(dict(requests=m,time=[R[0]["time"],R[-1]["time"]],bridges_total=len(tools),per_request=dict(min=min(n),median=st.median(n),max=max(n)),
 share_ge2=k/m,share_ge5=sum(x>=5 for x in n)/m,cheapest_not_fastest=diff/k,cheapest_time_over_fastest_median=st.median(spread_t),
 fastest_extra_cost_bps_median=st.median(spread_c),choice_depends_on_weight=swap/k),indent=1))
print(tools.most_common()); 
for s in ("USDC","ETH"):
    x=[a for a,r in zip(n,R) if r["job"][2]==s]; print(s,len(x),x and (min(x),st.median(x),max(x)))
