"""One time dataset preparation.

Takes the raw UCI Student Performance file and produces the artifact DVC
tracks. Three things happen here, and each one is a decision rather than a
formality.

1. G1 and G2 are dropped. They are the first and second period grades, and G2
   correlates with the target at 0.919. Keeping them produces a model that
   scores R2 0.89 and is useless, because a counselor who already has the
   second period grade does not need a prediction. This tool answers the
   question at the start of term, before any grade exists.

2. Missing values are injected, from a seed, into five columns a counselor
   plausibly would not have on intake day. The published file has zero missing
   cells. A real intake form has gaps, and the application has to handle a user
   who says "I do not know the mother's education level".

3. Nothing else is cleaned, because nothing else needs it. The file is already
   well formed.

Run once. After that, let DVC track the output.
"""
from __future__ import annotations

import hashlib
import io
import pathlib
import zipfile
from urllib.request import urlopen

import numpy as np
import pandas as pd

# The UCI archive serves a zip that contains a second zip. Downloading it here
# rather than committing the raw file means a clean clone can regenerate the
# tracked artifact from source.
SOURCE_URL = "https://archive.ics.uci.edu/static/public/320/student+performance.zip"
SOURCE_MEMBER = "student-por.csv"
OUTPUT_PATH = "data/raw/students.csv"
SEED = 18

# The grade columns that leak the answer.
LEAKY_COLUMNS = ["G1", "G2"]

# Columns a counselor may genuinely not know on day one, with the share of rows
# to blank. Two are categorical, so the categorical imputer gets exercised too.
MISSING_PLAN = {
    "Medu": 0.06,      # mother's education, often unknown on intake
    "Fedu": 0.07,      # father's education, unknown more often than the mother's
    "absences": 0.05,  # prior year absence count, may not have transferred yet
    "Mjob": 0.04,      # categorical
    "guardian": 0.03,  # categorical
}


def fetch_source() -> pd.DataFrame:
    """Download the UCI archive and read the Portuguese course file out of it.

    The maths file is in the same archive. It is not used, because 382 of its
    395 students also appear in the Portuguese file, and stacking the two would
    put the same student in both the training and the test split.
    """
    outer = zipfile.ZipFile(io.BytesIO(urlopen(SOURCE_URL).read()))
    inner = zipfile.ZipFile(io.BytesIO(outer.read("student.zip")))
    return pd.read_csv(io.BytesIO(inner.read(SOURCE_MEMBER)), sep=";")


def main() -> None:
    rng = np.random.default_rng(SEED)
    df = fetch_source()

    print(f"source: {df.shape[0]} rows, {df.shape[1]} columns")
    print(f"correlation of G2 with the target G3: {df['G2'].corr(df['G3']):.3f}")

    df = df.drop(columns=LEAKY_COLUMNS)

    for column, rate in MISSING_PLAN.items():
        mask = rng.random(len(df)) < rate
        df.loc[mask, column] = np.nan

    df.to_csv(OUTPUT_PATH, index=False)

    # Prove the regeneration matches the version DVC tracks. The injection is
    # seeded, so this should hold on any machine and any pandas version, and if
    # it ever stops holding the model would quietly be training on different
    # data from the one the metrics were measured on.
    digest = hashlib.md5(pathlib.Path(OUTPUT_PATH).read_bytes()).hexdigest()
    pointer = pathlib.Path(f"{OUTPUT_PATH}.dvc")
    if pointer.exists():
        for line in pointer.read_text().splitlines():
            stripped = line.strip().lstrip("-").strip()
            if stripped.startswith("md5:"):
                tracked = stripped.split("md5:", 1)[1].strip()
                state = "matches" if tracked == digest else "DOES NOT MATCH"
                print(f"\nmd5 {digest}")
                print(f"{state} the version tracked in {pointer}")
                break

    print(f"\nwrote {OUTPUT_PATH}: {df.shape[0]} rows, {df.shape[1]} columns")
    print(f"dropped: {', '.join(LEAKY_COLUMNS)}")
    print(f"missing cells injected: {int(df.isna().sum().sum())}")
    print(df.isna().sum()[lambda s: s > 0].to_string())
    print(f"\ntarget G3: min {df.G3.min()} max {df.G3.max()} "
          f"mean {df.G3.mean():.2f} | pass rate at 10 or above "
          f"{(df.G3 >= 10).mean():.1%}")


if __name__ == "__main__":
    main()
