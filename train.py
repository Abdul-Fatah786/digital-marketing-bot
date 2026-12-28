"""Train 3 models to predict purchase intent; save the best one."""
import os

import json

import joblib
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, confusion_matrix, f1_score,
                             precision_score, recall_score, roc_auc_score)
from sklearn.model_selection import GridSearchCV, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, OneHotEncoder, StandardScaler

from features import add_features

df = pd.read_csv("online_shoppers_intention.csv")

# 1. Data cleaning
print(f"Rows: {len(df)}, missing values: {df.isna().sum().sum()}, "
      f"duplicates: {df.duplicated().sum()}")
df = df.drop_duplicates().dropna().reset_index(drop=True)


X, y = df.drop(columns="Revenue"), df["Revenue"].astype(int)

categorical = ["Month", "VisitorType", "Weekend", "OperatingSystems",
               "Browser", "Region", "TrafficType"]
numeric = [c for c in add_features(X).columns if c not in categorical]
prep = ColumnTransformer([
    ("num", StandardScaler(), numeric),
    ("cat", OneHotEncoder(handle_unknown="ignore"), categorical),
])

X_train, X_test, y_train, y_test = train_test_split(
    X, y, test_size=0.2, stratify=y, random_state=42)

models = {
    "Logistic Regression": LogisticRegression(max_iter=2000),
    "Random Forest": RandomForestClassifier(
        n_estimators=300, min_samples_leaf=2, random_state=42),
    "Gradient Boosting": GradientBoostingClassifier(random_state=42),
}
pipes = {n: Pipeline([("features", FunctionTransformer(add_features)),
                      ("prep", prep), ("model", m)]) for n, m in models.items()}

# 3. Train/test split done above; 4. cross-validation:
# pick the model on training data only, so the test score stays honest
cv = {n: cross_val_score(p, X_train, y_train, cv=5, scoring="roc_auc").mean()
      for n, p in pipes.items()}

baseline = 1 - y_test.mean()
print(f"Baseline (predict 'no buy' for all): {baseline:.3f}\n")
model_metrics = {}
for name, pipe in pipes.items():
    pipe.fit(X_train, y_train)
    pred = pipe.predict(X_test)
    proba = pipe.predict_proba(X_test)[:, 1]
    m = {"cv_auc": cv[name], "accuracy": accuracy_score(y_test, pred),
         "precision": precision_score(y_test, pred),
         "recall": recall_score(y_test, pred),
         "f1": f1_score(y_test, pred),
         "auc": roc_auc_score(y_test, proba)}
    model_metrics[name] = m
    print(f"{name}: cv_auc={m['cv_auc']:.3f} acc={m['accuracy']:.3f} "
          f"precision={m['precision']:.3f} recall={m['recall']:.3f} "
          f"f1={m['f1']:.3f} auc={m['auc']:.3f}")

best = max(cv, key=cv.get)

# 5. Hyperparameter tuning of the best model (training data only)
grids = {
    "Gradient Boosting": {"model__n_estimators": [100, 200],
                          "model__learning_rate": [0.05, 0.1],
                          "model__max_depth": [2, 3]},
    "Random Forest": {"model__min_samples_leaf": [1, 2, 5]},
    "Logistic Regression": {"model__C": [0.1, 1, 10]},
}
search = GridSearchCV(pipes[best], grids[best], cv=5, scoring="roc_auc")
search.fit(X_train, y_train)
pipes[best] = search.best_estimator_
pred = pipes[best].predict(X_test)
proba = pipes[best].predict_proba(X_test)[:, 1]
tuned = {"best_params": search.best_params_,
         "accuracy": accuracy_score(y_test, pred),
         "recall": recall_score(y_test, pred),
         "f1": f1_score(y_test, pred)}
print(f"\nTuned: {tuned['best_params']} acc={tuned['accuracy']:.3f} "
      f"recall={tuned['recall']:.3f} f1={tuned['f1']:.3f}")
cm = confusion_matrix(y_test, pred).tolist()
print(f"\nBest: {best}")
print(confusion_matrix(y_test, pred))

print("\nBudget simulation (equal ad cost per visitor):")
order = proba.argsort()[::-1]
budget_sim = []
for share in (0.2, 0.3, 0.5):
    top = order[: int(share * len(order))]
    buyers = y_test.iloc[top].sum() / y_test.sum()
    row = {"share": share, "buyers_reached": float(buyers), "budget_saved": 1 - share}
    budget_sim.append(row)
    print(f"Target top {share:.0%}: reach {buyers:.1%} of buyers, "
          f"save {1 - share:.0%} budget")

os.makedirs("charts", exist_ok=True)
joblib.dump(pipes[best], "model.joblib")

# save sample from test split only (same split/random_state as above)
sample = X_test.sample(n=min(200, len(X_test)), random_state=42).copy()
sample.to_csv("sample_visitors.csv", index=False)

metrics = {
    "baseline_accuracy": baseline,
    "models": {n: {k: (float(v) if not isinstance(v, dict) else v) for k, v in m.items()}
               for n, m in model_metrics.items()},
    "best_model": best,
    "tuned": {k: (float(v) if isinstance(v, (int, float)) else v) for k, v in tuned.items()},
    "confusion_matrix": cm,
    "budget_simulation": budget_sim,
    "test_size": int(len(y_test)),
    "train_size": int(len(y_train)),
}
with open(os.path.join("charts", "metrics.json"), "w") as f:
    json.dump(metrics, f, indent=2)

# 6. Charts for the report
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sklearn.inspection import permutation_importance
from sklearn.metrics import ConfusionMatrixDisplay, RocCurveDisplay


def save(name):
    plt.tight_layout()
    plt.savefig(os.path.join("charts", f"{name}.png"), dpi=150)
    plt.close()


y.map({0: "No purchase", 1: "Purchase"}).value_counts().plot.bar(rot=0)
plt.title("Class distribution")
save("1_class_balance")

months = ["Feb", "Mar", "May", "June", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
(y.groupby(X["Month"]).mean().reindex(months) * 100).plot.bar(rot=0)
plt.title("Purchase rate by month (%)")
save("2_month_rate")

corr = add_features(X).select_dtypes("number").assign(Revenue=y).corr()
plt.figure(figsize=(12, 10))
plt.imshow(corr, cmap="coolwarm", vmin=-1, vmax=1)
plt.colorbar()
plt.xticks(range(len(corr)), corr.columns, rotation=90)
plt.yticks(range(len(corr)), corr.columns)
plt.title("Correlation heatmap")
save("3_heatmap")

ConfusionMatrixDisplay.from_estimator(
    pipes[best], X_test, y_test, display_labels=["No", "Buy"], cmap="Blues")
plt.title(f"Confusion matrix: {best}")
save("4_confusion_matrix")

ax = plt.gca()
for name, pipe in pipes.items():
    RocCurveDisplay.from_estimator(pipe, X_test, y_test, name=name, ax=ax)
plt.title("ROC curves")
save("5_roc")

imp = permutation_importance(pipes[best], X_test, y_test, scoring="roc_auc",
                             n_repeats=5, random_state=42)
pd.Series(imp.importances_mean, index=X.columns).nlargest(10)[::-1].plot.barh()
plt.title("Top 10 features (permutation importance)")
save("6_feature_importance")
