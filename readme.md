# AdSpend Saver

AdSpend Saver is a small FastAPI web app that scores website visitor sessions by purchase intent and helps allocate ad budget to the highest-probability visitors first.

## What it does

- Trains classification models on `online_shoppers_intention.csv` (`train.py`)
- Saves the best model to `model.joblib`
- Serves a web UI for CSV upload, budget inputs, intent scoring, and result download
- Shows model evaluation charts and metrics on a separate performance page

## Project structure

- `train.py` - trains models, evaluates them, saves `model.joblib`, charts, metrics, and `sample_visitors.csv`
- `features.py` - shared feature engineering used by training and the app
- `app.py` - FastAPI backend and static file serving
- `static/` - frontend (HTML/CSS/JS)
- `charts/` - training charts and `metrics.json`
- `sample_visitors.csv` - sample input generated from the test split only

## Setup

```powershell
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
```

## Train the model

```powershell
python train.py
```

This creates/updates:

- `model.joblib`
- `charts/metrics.json`
- `charts/*.png`
- `sample_visitors.csv` (sampled from the test split, same split/random_state as training)

## Run the app

```powershell
uvicorn app:app --reload
```

Open http://127.0.0.1:8000

## Using the app

1. Upload a CSV with the dataset feature columns (same columns as `online_shoppers_intention.csv`).
2. `Revenue` is optional if present; it is never used as input.
3. Enter cost per visitor and total ad budget.
4. The app returns purchase probability and intent for each visitor:
   - High: `>= 0.5`
   - Medium: `0.2` to `< 0.5`
   - Low: `< 0.2`
5. Budget is allocated to the highest-probability visitors first.

You can also click **Try sample data** to load `sample_visitors.csv`.

## API

`POST /predict` (multipart form)

- `file`: CSV file
- `cost_per_visitor`: number
- `total_budget`: number

Returns summary counts/budget numbers and per-visitor results.
