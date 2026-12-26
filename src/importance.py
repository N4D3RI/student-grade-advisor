"""Permutation importance, used to decide what the application asks for.

When a user has not said enough, the application has to ask for something. The
question is which features are worth asking about, and that should be measured
rather than guessed.

Permutation importance answers it directly: shuffle one feature's column in the
held out set, see how much worse the model gets, repeat. A feature whose
shuffling costs nothing is a feature not worth a question.

    python -m src.importance --config configs/config.yaml

Writes reports/feature_importance.json, which src/app.py reads to choose what
to ask for and in what order.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from sklearn.inspection import permutation_importance
from sklearn.pipeline import Pipeline

from src.config import load_config
from src.data import load_dataset, split_dataset
from src.preprocess import build_preprocessor, select_features
from src.train import build_model

REPORTS_DIR = Path("reports")


def compute(config_path: str, repeats: int = 20) -> dict:
    config = load_config(config_path)
    df = load_dataset(config.data["path"])

    X_train, X_test, y_train, y_test = split_dataset(
        df,
        test_size=config.training["test_size"],
        random_state=config.training["random_state"],
    )
    feature_subset = config.data.get("features")
    X_train = select_features(X_train, feature_subset)
    X_test = select_features(X_test, feature_subset)

    pipeline = Pipeline(
        [
            ("preprocess", build_preprocessor(
                X_train,
                numeric_strategy=config.training.get("numeric_impute", "median"),
                scale_numeric=config.training.get("scale_numeric", True),
            )),
            ("model", build_model(config.model)),
        ]
    ).fit(X_train, y_train)

    # Scored on negative MAE, so a positive importance means shuffling that
    # column made the average error worse, in grade points.
    result = permutation_importance(
        pipeline, X_test, y_test,
        scoring="neg_mean_absolute_error",
        n_repeats=repeats,
        random_state=config.training["random_state"],
        n_jobs=-1,
    )

    ranked = sorted(
        (
            {
                "feature": name,
                "importance": round(float(mean), 4),
                "std": round(float(std), 4),
            }
            for name, mean, std in zip(
                X_test.columns, result.importances_mean, result.importances_std,
                strict=True,
            )
        ),
        key=lambda item: item["importance"],
        reverse=True,
    )

    return {
        "scoring": "neg_mean_absolute_error",
        "n_repeats": repeats,
        "n_test": int(len(X_test)),
        "ranked": ranked,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Permutation importance.")
    parser.add_argument("--config", default="configs/config.yaml")
    parser.add_argument("--repeats", type=int, default=20)
    args = parser.parse_args()

    payload = compute(args.config, args.repeats)

    print("=" * 66)
    print("PERMUTATION IMPORTANCE  (grade points of MAE lost when shuffled)")
    print("=" * 66)
    for item in payload["ranked"][:12]:
        bar = "#" * max(0, int(item["importance"] * 60))
        print(f"{item['feature']:<16}{item['importance']:>8.4f}  {bar}")
    print("-" * 66)
    zero = [i["feature"] for i in payload["ranked"] if i["importance"] <= 0]
    print(f"{len(zero)} of {len(payload['ranked'])} features cost nothing when "
          f"shuffled, so there is no point asking about them.")

    REPORTS_DIR.mkdir(exist_ok=True)
    (REPORTS_DIR / "feature_importance.json").write_text(json.dumps(payload, indent=2))
    print(f"\nwrote {REPORTS_DIR}/feature_importance.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
