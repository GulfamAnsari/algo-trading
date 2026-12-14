import os, io, json, time
from pathlib import Path
import numpy as np, pandas as pd, requests, joblib
from fastapi import FastAPI, HTTPException, UploadFile, File
from pydantic import BaseModel, Field
from sklearn.ensemble import IsolationForest
from sklearn.calibration import CalibratedClassifierCV
from sklearn.metrics import roc_auc_score, brier_score_loss

ROOT=Path(__file__).parent
MODELS=Path(os.getenv("AI_MODEL_DIR",ROOT/"models"))
MODELS.mkdir(parents=True,exist_ok=True)
app=FastAPI(title="Algo Trading AI Intelligence",version="1.0.0")
loaded={}
cache={"at":0,"news":[]}
FEATURES=["return_1","return_3","return_6","range_pct","body_pct","volume_ratio","volatility_20","rsi_proxy","trend_ema","momentum_5"]

class PredictRequest(BaseModel):
    symbol:str
    candles:list[dict]=Field(default_factory=list)
    technical_score:float=0
    side:str="NEUTRAL"
    market_regime:str="UNAVAILABLE"

def get_model(name):
    path=MODELS/(name+".joblib")
    if name not in loaded and path.exists():
        try: loaded[name]=joblib.load(path)
        except Exception: return None
    return loaded.get(name)

def make_features(candles):
    d=pd.DataFrame(candles)
    if len(d)<25 or not {"open","high","low","close","volume"}.issubset(d): return None
    for c in ["open","high","low","close","volume"]: d[c]=pd.to_numeric(d[c],errors="coerce")
    close=d.close
    ret=close.pct_change()
    e20=close.ewm(span=20).mean()
    e50=close.ewm(span=50).mean()
    x=pd.DataFrame({
      "return_1":ret,"return_3":close.pct_change(3),"return_6":close.pct_change(6),
      "range_pct":(d.high-d.low)/close,"body_pct":(close-d.open)/d.open,
      "volume_ratio":d.volume/d.volume.shift(1).rolling(20).mean(),
      "volatility_20":ret.rolling(20).std(),
      "rsi_proxy":ret.clip(lower=0).rolling(14).mean()/(ret.abs().rolling(14).mean()+1e-9),
      "trend_ema":(e20-e50)/close,"momentum_5":close.pct_change(5)
    }).replace([np.inf,-np.inf],np.nan).dropna()
    return x[FEATURES] if len(x) else None

def get_news():
    url=os.getenv("STOCKMUNCH_NEWS_URL","").strip()
    if not url: return [],"NOT_CONFIGURED"
    if time.time()-cache["at"]<60: return cache["news"],"CACHED"
    try:
        headers={}
        key=os.getenv("STOCKMUNCH_API_KEY","")
        if key: headers["Authorization"]="Bearer "+key
        response=requests.get(url,headers=headers,timeout=3)
        response.raise_for_status()
        payload=response.json()
        rows=payload if isinstance(payload,list) else next((payload[k] for k in ("news","articles","data","results") if isinstance(payload.get(k),list)),[])
        items=[]
        for item in rows[:100]:
            if isinstance(item,dict):
                title=item.get("title") or item.get("headline") or ""
                body=item.get("summary") or item.get("description") or item.get("content") or ""
                if title or body: items.append({"symbol":str(item.get("symbol") or item.get("ticker") or "").upper(),"text":str(title)+". "+str(body)})
        cache.update(at=time.time(),news=items)
        return items,"AVAILABLE"
    except Exception as exc: return [],"FETCH_ERROR: "+type(exc).__name__

def score_news(text):
    if not text: return {"status":"NO_NEWS","label":"NEUTRAL","score":0}
    try:
        if "finbert" not in loaded:
            from transformers import pipeline
            model_name=os.getenv("FINBERT_MODEL","ProsusAI/finbert")
            loaded["finbert"]=pipeline("text-classification",model=model_name,tokenizer=model_name,truncation=True)
        result=loaded["finbert"](text[:4000])[0]
        label=result["label"].upper()
        score=float(result["score"])*(1 if label=="POSITIVE" else -1 if label=="NEGATIVE" else 0)
        return {"status":"AVAILABLE","label":label,"score":round(score,4)}
    except Exception as exc: return {"status":"NOT_READY","label":"NEUTRAL","score":0,"reason":type(exc).__name__}

@app.get("/health")
def health():
    return {"ok":True,"models":{"lightgbm_xgboost":"READY" if get_model("target_before_stop") else "NOT_TRAINED","hmm":"READY" if get_model("market_regime") else "NOT_TRAINED","finbert":"LAZY_LOAD","isolation_forest":"READY" if get_model("anomaly") else "NOT_TRAINED"},"stockmunch":"CONFIGURED" if os.getenv("STOCKMUNCH_NEWS_URL") else "NOT_CONFIGURED"}

@app.post("/predict")
def predict(req:PredictRequest):
    x=make_features(req.candles)
    news,news_status=get_news()
    relevant=" ".join(n["text"] for n in news if not n["symbol"] or n["symbol"]==req.symbol.upper())
    result={"symbol":req.symbol,"status":"SHADOW_ONLY","modelVersion":"ai-v1","targetBeforeStopProbability":None,"probabilityStatus":"NOT_TRAINED","regime":{"label":"UNAVAILABLE","status":"NOT_TRAINED"},"anomaly":{"flag":None,"score":None,"status":"NOT_TRAINED"},"newsSentiment":score_news(relevant),"stockmunchStatus":news_status}
    if x is None: result["status"]="INSUFFICIENT_FEATURE_HISTORY"; return result
    row=x.iloc[-1:]
    clf=get_model("target_before_stop")
    if clf is not None:
        try: result.update(targetBeforeStopProbability=round(float(clf.predict_proba(row)[0][1]),4),probabilityStatus="AVAILABLE")
        except Exception as exc: result["probabilityStatus"]="ERROR: "+type(exc).__name__
    hmm=get_model("market_regime")
    if hmm is not None:
        try:
            state=int(hmm.predict(x.tail(100))[-1])
            labels=get_model("market_regime_labels") or {}
            result["regime"]={"label":labels.get(str(state),"REGIME_"+str(state)),"state":state,"status":"AVAILABLE"}
        except Exception: result["regime"]={"label":"UNAVAILABLE","status":"ERROR"}
    anomaly=get_model("anomaly")
    if anomaly is not None:
        try: result["anomaly"]={"flag":bool(anomaly.predict(row)[0]==-1),"score":round(float(anomaly.decision_function(row)[0]),5),"status":"AVAILABLE"}
        except Exception: pass
    return result

@app.post("/train")
async def train(file:UploadFile=File(...)):
    try: data=pd.read_csv(io.BytesIO(await file.read()))
    except Exception: raise HTTPException(400,"Upload a valid CSV.")
    missing=set(FEATURES+["target_before_stop"])-set(data.columns)
    if missing: raise HTTPException(400,"Missing columns: "+", ".join(sorted(missing)))
    data=data.replace([np.inf,-np.inf],np.nan).dropna(subset=FEATURES+["target_before_stop"])
    if len(data)<500 or data.target_before_stop.nunique()!=2: raise HTTPException(400,"Need at least 500 ordered labelled rows and both outcome classes.")
    split=int(len(data)*.8)
    X=data[FEATURES].astype(float); y=data.target_before_stop.astype(int)
    xt,xv=X.iloc[:split],X.iloc[split:]; yt,yv=y.iloc[:split],y.iloc[split:]
    if yv.nunique()!=2: raise HTTPException(400,"Chronological holdout must contain both classes.")
    try:
        from lightgbm import LGBMClassifier
        base=LGBMClassifier(n_estimators=250,max_depth=5,learning_rate=.03,num_leaves=15,verbosity=-1,class_weight="balanced")
        model_name="LightGBM"
    except Exception:
        from xgboost import XGBClassifier
        base=XGBClassifier(n_estimators=250,max_depth=4,learning_rate=.03,eval_metric="logloss")
        model_name="XGBoost"
    base.fit(xt,yt)
    calibrated=CalibratedClassifierCV(base,method="sigmoid",cv="prefit")
    calibrated.fit(xv,yv)
    pred=calibrated.predict_proba(xv)[:,1]
    joblib.dump(calibrated,MODELS/"target_before_stop.joblib"); loaded["target_before_stop"]=calibrated
    anomaly=IsolationForest(n_estimators=200,contamination=.02,random_state=42).fit(xt)
    joblib.dump(anomaly,MODELS/"anomaly.joblib"); loaded["anomaly"]=anomaly
    hmm_status="UNAVAILABLE"
    try:
        from hmmlearn.hmm import GaussianHMM
        hmm=GaussianHMM(n_components=3,covariance_type="diag",n_iter=200,random_state=42).fit(xt)
        joblib.dump(hmm,MODELS/"market_regime.joblib")
        joblib.dump({"0":"REGIME_0","1":"REGIME_1","2":"REGIME_2"},MODELS/"market_regime_labels.joblib")
        loaded["market_regime"]=hmm; hmm_status="READY"
    except Exception: pass
    metrics={"rows":len(data),"trainRows":len(xt),"holdoutRows":len(xv),"rocAuc":round(float(roc_auc_score(yv,pred)),4),"brierScore":round(float(brier_score_loss(yv,pred)),4),"classifier":model_name}
    (MODELS/"training_metrics.json").write_text(json.dumps(metrics,indent=2))
    return {"trained":True,"metrics":metrics,"models":{"classifier":model_name,"isolationForest":"READY","hmm":hmm_status},"warning":"Research diagnostics only. Validate with walk-forward testing, fees and slippage before any live use."}
