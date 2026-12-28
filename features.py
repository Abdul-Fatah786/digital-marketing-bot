"""Shared feature engineering for training and inference."""


def add_features(d):
    d = d.copy()
    pages = d["Administrative"] + d["Informational"] + d["ProductRelated"]
    time = (d["Administrative_Duration"] + d["Informational_Duration"]
            + d["ProductRelated_Duration"])
    d["TotalPages"] = pages
    d["TotalDuration"] = time
    d["TimePerPage"] = time / pages.clip(lower=1)
    d["ProductShare"] = d["ProductRelated"] / pages.clip(lower=1)
    return d
