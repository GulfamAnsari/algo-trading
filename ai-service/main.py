import os, io, json, time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path
from dotenv import load_dotenv
import numpy as np, pandas as pd, requests, joblib
from fastapi import FastAPI, HTTPException, UploadFile, File
from pydantic import BaseModel, Field
from sklearn.ensemble import IsolationForest
from sklearn.calibration import CalibratedClassifierCV
from sklearn.metrics import roc_auc_score, brier_score_loss
from sklearn.preprocessing import StandardScaler

ROOT=Path(__file__).parent
load_dotenv(ROOT/".env")
MODELS=Path(os.getenv("AI_MODEL_DIR",ROOT/"models"))
MODELS.mkdir(parents=True,exist_ok=True)
app=FastAPI(title="Algo Trading AI Intelligence",version="1.1.0")
loaded={}
cache={"at":0,"news":[],"status":"NOT_CONFIGURED"}
FEATURES=["return_1","return_3","return_6","range_pct","body_pct","volume_ratio","volatility_20","rsi_proxy","trend_ema","momentum_5"]
ADAPTIVE_MIN_ROWS=60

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
    """Fetch today's StockMunch headlines. Credentials are read only from the AI service environment."""
    url=os.getenv("STOCKMUNCH_NEWS_URL","").strip()
    if not url: return [],"NOT_CONFIGURED"
    if time.time()-cache["at"]<60: return cache["news"],cache["status"]
    try:
        headers={"Accept":"application/json"}
        key=os.getenv("STOCKMUNCH_API_KEY","").strip()
        if key: headers["Authorization"]="Bearer "+key
        today=datetime.now(ZoneInfo("Asia/Kolkata")).date()
        lookback=max(1,min(int(os.getenv("STOCKMUNCH_NEWS_LOOKBACK_DAYS","1")),7))
        params={
            "from":(today-timedelta(days=lookback-1)).isoformat(),
            "to":today.isoformat(),
            "limit":min(100,max(1,int(os.getenv("STOCKMUNCH_NEWS_LIMIT","100")))),
            "sort":"published_at",
            "order":"desc",
            "page":1
        }
        response=requests.get(url,headers=headers,params=params,timeout=8)
        response.raise_for_status()
        payload=response.json()
        def find_article_rows(value, depth=0):
            if depth > 4: return None
            if isinstance(value, list):
                if value and all(isinstance(entry, dict) for entry in value): return value
                for entry in value:
                    found=find_article_rows(entry, depth+1)
                    if found is not None: return found
            if isinstance(value, dict):
                for key_name in ("news","articles","items","results","data"):
                    if key_name in value:
                        found=find_article_rows(value[key_name], depth+1)
                        if found is not None: return found
            return None
        rows=payload if isinstance(payload,list) else (find_article_rows(payload) or [])
        items=[]
        seen=set()
        for item in rows[:params["limit"]]:
            if not isinstance(item,dict): continue
            title=item.get("title") or item.get("headline") or ""
            body=item.get("summary") or item.get("description") or item.get("content") or ""
            text_value=(str(title)+". "+str(body)).strip(" .")
            if not text_value: continue
            symbol=str(item.get("symbol") or item.get("ticker") or "").upper().strip()
            identity=(symbol,text_value[:500].lower())
            if identity in seen: continue
            seen.add(identity)
            items.append({"symbol":symbol,"text":text_value,"publishedAt":item.get("published_at") or item.get("publishedAt") or item.get("created_at")})
        cache.update(at=time.time(),news=items,status="AVAILABLE" if items else "EMPTY_FEED")
        return items,cache["status"]
    except Exception as exc:
        cache.update(at=time.time(),news=[],status="FETCH_ERROR: "+type(exc).__name__)
        return [],cache["status"]

def score_news(articles):
    if not articles:
        return {"status":"NO_NEWS","label":"NO_NEWS","score":None,"articleCount":0,"reason":"No matching StockMunch articles were returned; this is not a neutral sentiment reading."}
    try:
        if "finbert" not in loaded:
            from transformers import pipeline
            model_name=os.getenv("FINBERT_MODEL","ProsusAI/finbert")
            loaded["finbert"]=pipeline("text-classification",model=model_name,tokenizer=model_name,truncation=True)
        texts=[str(article.get("text",""))[:1200] for article in articles if article.get("text")]
        if not texts:
            return {"status":"NO_NEWS","label":"NO_NEWS","score":None,"articleCount":0,"reason":"Matching articles contained no usable headline or summary text."}
        predictions=loaded["finbert"](texts,truncation=True,batch_size=8)
        weighted=[]
        for prediction in predictions:
            label=str(prediction.get("label","")).upper()
            confidence=float(prediction.get("score",0))
            polarity=1 if "POSITIVE" in label else -1 if "NEGATIVE" in label else 0
            weighted.append(polarity*confidence)
        score=float(sum(weighted)/len(weighted)) if weighted else 0.0
        label="POSITIVE" if score >= 0.15 else "NEGATIVE" if score <= -0.15 else "NEUTRAL"
        return {"status":"AVAILABLE","label":label,"score":round(score,4),"articleCount":len(weighted),"positiveCount":sum(x>0 for x in weighted),"negativeCount":sum(x<0 for x in weighted)}
    except Exception as exc:
        return {"status":"NOT_READY","label":"UNAVAILABLE","score":None,"articleCount":len(articles),"reason":type(exc).__name__}

def adaptive_models(x):
    """Fit per-symbol, rolling-window research models. These are diagnostics, not execution signals."""
    result={"regime":{"label":"UNAVAILABLE","status":"INSUFFICIENT_HISTORY"},"anomaly":{"flag":None,"score":None,"status":"INSUFFICIENT_HISTORY"}}
    if len(x)<ADAPTIVE_MIN_ROWS: return result
    history=x.iloc[:-1].tail(300).copy()
    latest=x.iloc[-1:].copy()
    try:
        from hmmlearn.hmm import GaussianHMM
        cols=["trend_ema","momentum_5","volatility_20"]
        scaler=StandardScaler().fit(history[cols])
        train=scaler.transform(history[cols])
        hmm=GaussianHMM(n_components=3,covariance_type="diag",n_iter=100,random_state=42,min_covar=1e-4)
        hmm.fit(train)
        state=int(hmm.predict(scaler.transform(x.tail(100)[cols]))[-1])
        states=hmm.predict(train)
        composite=history["trend_ema"].to_numpy()+history["momentum_5"].to_numpy()
        means={int(s):float(np.mean(composite[states==s])) for s in np.unique(states) if np.any(states==s)}
        ordered=sorted(means,key=means.get)
        labels={ordered[0]:"BEARISH",ordered[-1]:"BULLISH"}
        if len(ordered)>2: labels[ordered[1]]="SIDEWAYS"
        label=labels.get(state,"SIDEWAYS")
        result["regime"]={"label":label,"state":state,"status":"AVAILABLE_ADAPTIVE","windowRows":len(history)}
    except Exception as exc:
        result["regime"]={"label":"UNAVAILABLE","status":"ADAPTIVE_ERROR","reason":type(exc).__name__}
    try:
        anomaly=IsolationForest(n_estimators=150,contamination=0.025,random_state=42).fit(history[FEATURES])
        flag=bool(anomaly.predict(latest[FEATURES])[0]==-1)
        result["anomaly"]={"flag":flag,"score":round(float(anomaly.decision_function(latest[FEATURES])[0]),5),"status":"AVAILABLE_ADAPTIVE","windowRows":len(history)}
    except Exception as exc:
        result["anomaly"]={"flag":None,"score":None,"status":"ADAPTIVE_ERROR","reason":type(exc).__name__}
    return result

@app.get("/health")
def health():
    classifier=get_model("target_before_stop")
    hmm=get_model("market_regime")
    hmm_scaler=get_model("market_regime_scaler")
    anomaly=get_model("anomaly")
    news_configured=bool(os.getenv("STOCKMUNCH_NEWS_URL","").strip())
    return {
      "ok":True,"service":"ONLINE",
      "models":{
        "lightgbm_xgboost":"READY_TRAINED" if classifier else "NEEDS_LABELLED_TRAINING_DATA",
        "hmm":"TRAINED" if hmm and hmm_scaler else "ADAPTIVE_PER_SYMBOL_ON_INFERENCE",
        "finbert":"LOADED" if "finbert" in loaded else ("READY_ON_DEMAND" if news_configured else "WAITING_FOR_STOCKMUNCH_NEWS"),
        "isolation_forest":"TRAINED" if anomaly else "ADAPTIVE_PER_SYMBOL_ON_INFERENCE"
      },
      "stockmunch":"CONFIGURED" if news_configured else "NOT_CONFIGURED",
      "capabilities":{"probability":"SUPERVISED_MODEL_REQUIRED" if not classifier else "ACTIVE","regime":"ADAPTIVE","anomaly":"ADAPTIVE","news":"WAITING_FOR_FEED" if not news_configured else "ON_DEMAND"},
      "training":{"requiredColumns":FEATURES+["target_before_stop"],"minimumRows":500,"endpoint":"/train"}
    }

@app.post("/predict")
def predict(req:PredictRequest):
    x=make_features(req.candles)
    news,news_status=get_news()
    relevant=[n for n in news if not n["symbol"] or n["symbol"]==req.symbol.upper()]
    result={"symbol":req.symbol,"status":"SHADOW_ONLY","modelVersion":"ai-v1.2","targetBeforeStopProbability":None,"probabilityStatus":"NEEDS_TRAINING_DATA","regime":{"label":"UNAVAILABLE","status":"NOT_RUN"},"anomaly":{"flag":None,"score":None,"status":"NOT_RUN"},"newsSentiment":score_news(relevant),"stockmunchStatus":news_status,"stockmunchArticleCount":len(news),"matchedArticleCount":len(relevant)}
    if x is None:
        result["status"]="INSUFFICIENT_FEATURE_HISTORY"
        result["probabilityStatus"]="INSUFFICIENT_FEATURE_HISTORY"
        result["regime"]={"label":"UNAVAILABLE","status":"INSUFFICIENT_HISTORY"}
        result["anomaly"]={"flag":None,"score":None,"status":"INSUFFICIENT_HISTORY"}
        return result
    row=x.iloc[-1:]
    clf=get_model("target_before_stop")
    if clf is not None:
        try: result.update(targetBeforeStopProbability=round(float(clf.predict_proba(row)[0][1]),4),probabilityStatus="AVAILABLE")
        except Exception as exc: result["probabilityStatus"]="INFERENCE_ERROR: "+type(exc).__name__
    adaptive=adaptive_models(x)
    result["regime"]=adaptive["regime"]
    result["anomaly"]=adaptive["anomaly"]
    # A separately trained HMM, if present, takes precedence over the rolling adaptive estimate.
    hmm=get_model("market_regime")
    scaler=get_model("market_regime_scaler")
    if hmm is not None and scaler is not None:
        try:
            hmm_input=scaler.transform(x.tail(100)[["trend_ema","momentum_5","volatility_20"]])
            state=int(hmm.predict(hmm_input)[-1])
            labels=get_model("market_regime_labels") or {}
            result["regime"]={"label":labels.get(str(state),"REGIME_"+str(state)),"state":state,"status":"AVAILABLE_TRAINED"}
        except Exception as exc: result["regime"]={"label":adaptive["regime"]["label"],"status":"ADAPTIVE_FALLBACK","reason":type(exc).__name__}
    anomaly=get_model("anomaly")
    if anomaly is not None:
        try: result["anomaly"]={"flag":bool(anomaly.predict(row)[0]==-1),"score":round(float(anomaly.decision_function(row)[0]),5),"status":"AVAILABLE_TRAINED"}
        except Exception as exc: result["anomaly"]={"flag":None,"score":None,"status":"TRAINED_MODEL_ERROR","reason":type(exc).__name__}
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
        hmm_cols=["trend_ema","momentum_5","volatility_20"]
        scaler=StandardScaler().fit(xt[hmm_cols])
        hmm=GaussianHMM(n_components=3,covariance_type="diag",n_iter=200,random_state=42,min_covar=1e-4).fit(scaler.transform(xt[hmm_cols]))
        states=hmm.predict(scaler.transform(xt[hmm_cols]))
        composite=xt["trend_ema"].to_numpy()+xt["momentum_5"].to_numpy()
        means={int(s):float(np.mean(composite[states==s])) for s in np.unique(states) if np.any(states==s)}
        ordered=sorted(means,key=means.get)
        labels={str(ordered[0]):"BEARISH",str(ordered[-1]):"BULLISH"}
        if len(ordered)>2: labels[str(ordered[1])]="SIDEWAYS"
        joblib.dump(hmm,MODELS/"market_regime.joblib")
        joblib.dump(scaler,MODELS/"market_regime_scaler.joblib")
        joblib.dump(labels,MODELS/"market_regime_labels.joblib")
        loaded["market_regime"]=hmm; loaded["market_regime_scaler"]=scaler; loaded["market_regime_labels"]=labels; hmm_status="READY"
    except Exception: pass
    metrics={"rows":len(data),"trainRows":len(xt),"holdoutRows":len(xv),"rocAuc":round(float(roc_auc_score(yv,pred)),4),"brierScore":round(float(brier_score_loss(yv,pred)),4),"classifier":model_name}
    (MODELS/"training_metrics.json").write_text(json.dumps(metrics,indent=2))
    return {"trained":True,"metrics":metrics,"models":{"classifier":model_name,"isolationForest":"READY","hmm":hmm_status},"warning":"Research diagnostics only. Validate with walk-forward testing, fees and slippage before any live use."}
