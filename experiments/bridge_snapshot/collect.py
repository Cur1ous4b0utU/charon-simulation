import json, time, itertools, subprocess, datetime, os
USDC={1:"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",42161:"0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
 8453:"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",10:"0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
 137:"0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",43114:"0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E"}
ETH="0x0000000000000000000000000000000000000000"
jobs=[(a,b,"USDC",USDC[a],USDC[b],amt) for a,b in itertools.permutations(USDC,2) for amt in ("100000000","10000000000")]
jobs+=[(a,b,"ETH",ETH,ETH,"100000000000000000") for a,b in itertools.permutations((1,42161,8453,10),2)]
out="raw.jsonl"; done=set()
if os.path.exists(out): done={tuple(json.loads(l)["job"]) for l in open(out)}
with open(out,"a") as f:
  for a,b,sym,ta,tb,amt in jobs:
    if (a,b,sym,amt) in done: continue
    body=json.dumps(dict(fromChainId=a,toChainId=b,fromTokenAddress=ta,toTokenAddress=tb,fromAmount=amt,options=dict(order="CHEAPEST",allowSwitchChain=False)))
    r=subprocess.run(["curl","-s","-m","40","-X","POST","https://li.quest/v1/advanced/routes","-H","content-type: application/json","-d",body],capture_output=True,text=True).stdout
    try: d=json.loads(r)
    except Exception: d={"message":r[:200]}
    if "routes" not in d: print("stop",a,b,sym,str(d)[:200]); break
    rows=[dict(tools=[x["tool"] for x in q["steps"]],inner=[y["tool"] for x in q["steps"] for y in x.get("includedSteps",[]) if y["type"]=="cross"],
      duration_s=sum(x["estimate"]["executionDuration"] for x in q["steps"]),
      from_usd=float(q["fromAmountUSD"]),to_usd=float(q["toAmountUSD"]),gas_usd=float(q.get("gasCostUSD") or 0)) for q in d["routes"]]
    f.write(json.dumps(dict(time=datetime.datetime.utcnow().isoformat(),job=(a,b,sym,amt),routes=rows))+"\n"); f.flush()
    time.sleep(4)
