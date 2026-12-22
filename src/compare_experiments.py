"""Query MLflow programmatically and rank the runs.

Reading the MLflow UI is fine for a human. Automation needs an answer it can
act on: a ranked table and one best run id, written to reports/ so the app can
load the winning model without anyone copying a hash by hand.

    python -m src.compare_experiments --config configs/config.yaml
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import mlflow
import pandas as pd

from src.config import load_config

METRICS = ["mae", "rmse", "r2", "pass_accuracy"]
LOWER_IS_BETTER = {"mae", "rmse", "mse"}
DISPLAY_COLUMNS = ["run_name", "model_type", *METRICS, "threshold_check"]


def fetch_runs(tracking_uri: str, experiment_name: str) -> pd.DataFrame:
    mlflow.set_tracking_uri(tracking_uri)
    experiment = mlflow.get_experiment_by_name(experiment_name)
    if experiment is None:
        raise RuntimeError(
            f"Experiment '{experiment_name}' not found at {tracking_uri}. "
            "Run training at least once first."
        )

    runs = mlflow.search_runs(experiment_ids=[experiment.experiment_id])
    if runs.empty:
        raise RuntimeError(f"Experiment '{experiment_name}' has no runs.")
    return runs


def tidy(runs: pd.DataFrame) -> pd.DataFrame:
    frame = pd.DataFrame(
        {
            "run_id": runs["run_id"],
            "run_name": runs.get("tags.mlflow.runName"),
            "model_type": runs.get("params.model_type"),
            "n_features": runs.get("params.n_features_in"),
            "data_version": runs.get("params.data_version"),
            "threshold_check": runs.get("tags.threshold_check"),
        }
    )
    for metric in [*METRICS, "baseline_mae"]:
        column = f"metrics.{metric}"
        frame[metric] = runs[column] if column in runs else pd.NA
    return frame


def main() -> int:
    parser = argparse.ArgumentParser(description="Compare MLflow runs.")
    parser.add_argument("--config", default="configs/config.yaml")
    parser.add_argument("--metric", default="mae", help="Metric used to rank runs.")
    parser.add_argument("--passing-only", action="store_true")
    parser.add_argument("--output-dir", default="reports")
    args = parser.parse_args()

    config = load_config(args.config)
    runs = fetch_runs(config.mlflow["tracking_uri"], config.mlflow["experiment_name"])

    ascending = args.metric in LOWER_IS_BETTER
    frame = (
        tidy(runs)
        .sort_values(args.metric, ascending=ascending)
        .reset_index(drop=True)
    )

    candidates = frame
    if args.passing_only:
        candidates = frame[frame["threshold_check"] == "pass"]
        if candidates.empty:
            print("No run cleared its thresholds. Nothing to promote.")
            return 1

    best = candidates.iloc[0]

    print("=" * 86)
    print(f"EXPERIMENT: {config.mlflow['experiment_name']}   "
          f"({len(frame)} runs, ranked by {args.metric}, "
          f"{'lower' if ascending else 'higher'} is better)")
    print("=" * 86)
    print(frame[DISPLAY_COLUMNS].to_string(index=False))
    print("-" * 86)
    print(f"BEST RUN   {best['run_name']}  ({best['model_type']})")
    print(f"run_id     {best['run_id']}")
    print(f"{args.metric:<11}{best[args.metric]:.4f}"
          f"   against a predict-the-mean baseline of {best['baseline_mae']:.4f}")
    print(f"gate       {best['threshold_check']}")

    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    frame.to_csv(output_dir / "experiment_comparison.csv", index=False)
    (output_dir / "best_run.json").write_text(
        json.dumps(
            {
                "run_id": best["run_id"],
                "run_name": best["run_name"],
                "model_type": best["model_type"],
                "ranking_metric": args.metric,
                "ranking_metric_value": float(best[args.metric]),
                "baseline_mae": float(best["baseline_mae"]),
                "threshold_check": best["threshold_check"],
                "data_version": best["data_version"],
                "model_uri": f"runs:/{best['run_id']}/model",
            },
            indent=2,
        )
    )
    # The radii belong to one fitted pipeline, so the file the application
    # reads has to come from the run it is serving. Copying the winner's
    # artifact here is what keeps calibration and inference on the same model.
    try:
        import mlflow.artifacts

        local = mlflow.artifacts.download_artifacts(
            run_id=best["run_id"], artifact_path="conformal.json"
        )
        (output_dir / "conformal.json").write_text(Path(local).read_text())
        print(f"copied the winning run's conformal radii to "
              f"{output_dir}/conformal.json")
    except Exception as error:  # noqa: BLE001
        print(f"could not fetch conformal.json for the best run: {error}")

    (output_dir / "experiment_comparison.md").write_text(
        f"# Experiment comparison\n\n"
        f"Experiment `{config.mlflow['experiment_name']}`, {len(frame)} runs "
        f"ranked by `{args.metric}`.\n\n"
        f"{frame[DISPLAY_COLUMNS].to_markdown(index=False)}\n\n"
        f"Best run: **{best['run_name']}** "
        f"({args.metric} {best[args.metric]:.4f}, gate {best['threshold_check']}).\n"
    )

    print(f"\nWrote {output_dir}/experiment_comparison.csv, .md and best_run.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
