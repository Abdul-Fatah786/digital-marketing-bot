from pathlib import Path
from typing import Optional

import io
import joblib
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from features import add_features  # noqa: F401 - needed for joblib-loaded pipeline

BASE = Path(__file__).resolve().parent
MODEL_PATH = BASE / "model.joblib"
SAMPLE_PATH = BASE / "sample_visitors.csv"
METRICS_PATH = BASE / "charts" / "metrics.json"

REQUIRED_COLUMNS = [
    "Administrative", "Administrative_Duration", "Informational",
    "Informational_Duration", "ProductRelated", "ProductRelated_Duration",
    "BounceRates", "ExitRates", "PageValues", "SpecialDay", "Month",
    "OperatingSystems", "Browser", "Region", "TrafficType",
    "VisitorType", "Weekend",
]
OPTIONAL_COLUMNS = ["Revenue"]

app = FastAPI(title="AdSpend Saver")

model = None


def load_model():
    global model
    if not MODEL_PATH.exists():
        raise RuntimeError("model.joblib not found. Run train.py first.")
    model = joblib.load(MODEL_PATH)
    return model


def get_model():
    global model
    if model is None:
        load_model()
    return model


@app.on_event("startup")
def startup():
    load_model()


def validate_and_prepare(df: pd.DataFrame) -> pd.DataFrame:
    # normalize column names (strip whitespace)
    df.columns = [c.strip() for c in df.columns]

    missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
    if missing:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "Missing required columns.",
                "missing_columns": missing,
                "required_columns": REQUIRED_COLUMNS,
                "note": "Revenue is optional and is never used as input."
            },
        )

    # drop Revenue if present (never used as input)
    extra = [c for c in df.columns if c not in REQUIRED_COLUMNS and c not in OPTIONAL_COLUMNS]
    # keep only required columns in expected order (ignore extras/revenue)
    out = df[REQUIRED_COLUMNS].copy()

    # basic type coercion/validation
    numeric_cols = [
        "Administrative", "Administrative_Duration", "Informational",
        "Informational_Duration", "ProductRelated", "ProductRelated_Duration",
        "BounceRates", "ExitRates", "PageValues", "SpecialDay",
        "OperatingSystems", "Browser", "Region", "TrafficType",
    ]
    for col in numeric_cols:
        out[col] = pd.to_numeric(out[col], errors="coerce")
    bad_numeric = [c for c in numeric_cols if out[c].isna().any()]
    if bad_numeric:
        rows = {}
        for c in bad_numeric:
            idxs = out.index[out[c].isna()].tolist()[:5]
            rows[c] = [int(i) + 2 for i in idxs]  # header is row 1
        raise HTTPException(
            status_code=400,
            detail={
                "error": "Invalid numeric values found.",
                "columns": bad_numeric,
                "example_row_numbers": rows,
                "note": "Row numbers are CSV line numbers (including header)."
            },
        )

    # normalize Weekend to bool
    if out["Weekend"].dtype == object:
        out["Weekend"] = out["Weekend"].map(
            lambda v: str(v).strip().lower() in ("true", "1", "yes")
        )
    else:
        out["Weekend"] = out["Weekend"].astype(bool)

    # Ensure string columns are strings
    out["Month"] = out["Month"].astype(str).str.strip()
    out["VisitorType"] = out["VisitorType"].astype(str).str.strip()

    if len(out) == 0:
        raise HTTPException(status_code=400, detail={"error": "CSV has no data rows."})

    return out


def intent_label(p: float) -> str:
    if p >= 0.5:
        return "High"
    if p >= 0.2:
        return "Medium"
    return "Low"


@app.get("/", response_class=HTMLResponse)
def index():
    return FileResponse(BASE / "static" / "index.html")


@app.get("/performance", response_class=HTMLResponse)
def performance():
    return FileResponse(BASE / "static" / "performance.html")


@app.get("/api/metrics")
def metrics():
    if not METRICS_PATH.exists():
        raise HTTPException(status_code=404, detail="metrics.json not found. Run train.py.")
    return JSONResponse(content=pd.read_json(METRICS_PATH, typ="series").to_dict() if False else __import__("json").loads(METRICS_PATH.read_text()))


@app.get("/sample")
def sample():
    if not SAMPLE_PATH.exists():
        raise HTTPException(status_code=404, detail="sample_visitors.csv not found. Run train.py.")
    return FileResponse(SAMPLE_PATH, filename="sample_visitors.csv", media_type="text/csv")


@app.post("/predict")
async def predict(
    file: UploadFile = File(...),
    cost_per_visitor: float = Form(...),
    total_budget: float = Form(...),
):
    if cost_per_visitor < 0:
        raise HTTPException(status_code=400, detail={"error": "Cost per visitor must be >= 0."})
    if total_budget < 0:
        raise HTTPException(status_code=400, detail={"error": "Total ad budget must be >= 0."})

    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail={"error": "Please upload a .csv file."})

    try:
        raw = await file.read()
        df = pd.read_csv(io.BytesIO(raw))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail={"error": f"Could not read CSV: {e}"})

    clean = validate_and_prepare(df)
    mdl = get_model()

    try:
        probs = mdl.predict_proba(clean)[:, 1]
    except Exception as e:
        raise HTTPException(status_code=400, detail={"error": f"Model prediction failed: {e}"})

    n = len(clean)
    if cost_per_visitor > 0:
        max_affordable = int(total_budget // cost_per_visitor)
    else:
        max_affordable = n  # free traffic: budget covers all
    max_affordable = max(0, min(max_affordable, n))

    # rank by probability desc; stable for ties
    order = sorted(range(n), key=lambda i: (-float(probs[i]), i))
    targeted = set(order[:max_affordable])

    results = []
    high = medium = low = 0
    for i in range(n):
        p = float(probs[i])
        intent = intent_label(p)
        if intent == "High":
            high += 1
        elif intent == "Medium":
            medium += 1
        else:
            low += 1
        row = {
            "index": i + 1,
            "probability": round(p, 6),
            "probability_pct": round(p * 100, 2),
            "intent": intent,
            "targeted": i in targeted,
        }
        # include a few key original fields for context
        for col in ["Month", "VisitorType", "PageValues", "ProductRelated", "BounceRates", "ExitRates"]:
            val = clean.iloc[i][col]
            row[col] = bool(val) if col == "Weekend" else (float(val) if isinstance(val, (int, float)) and col not in ("Month","VisitorType") else val)
        # fix types for JSON
        for k, v in row.items():
            if hasattr(v, "item"):
                row[k] = v.item()
        results.append(row)

    # sort results by probability desc for display
    results.sort(key=lambda r: (-r["probability"], r["index"]))

    budget_spent = round(max_affordable * cost_per_visitor, 2)
    budget_saved = round(max(0.0, total_budget - budget_spent), 2)
    wasted_on_low = round((n - max_affordable) * cost_per_visitor, 2)

    return {
        "summary": {
            "total_visitors": n,
            "high_intent": high,
            "medium_intent": medium,
            "low_intent": low,
            "cost_per_visitor": cost_per_visitor,
            "total_budget": total_budget,
            "visitors_targeted": max_affordable,
            "visitors_skipped": n - max_affordable,
            "budget_spent": budget_spent,
            "budget_saved": budget_saved,
            "spend_avoided_on_skipped": wasted_on_low,
        },
        "results": results,
    }


app.mount("/charts", StaticFiles(directory=str(BASE / "charts")), name="charts")
app.mount("/static", StaticFiles(directory=str(BASE / "static")), name="static")
