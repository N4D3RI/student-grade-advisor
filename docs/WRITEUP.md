# Early term student grade advisor

[![ML pipeline](https://github.com/N4D3RI/student-grade-advisor/actions/workflows/ci.yml/badge.svg)](https://github.com/N4D3RI/student-grade-advisor/actions/workflows/ci.yml)

An end to end ML system that estimates a secondary school student's final grade
from background and behaviour alone, and lets a counsellor ask for that estimate
in plain English.

TripleTen AI and Machine Learning capstone. The reasoning behind every design
decision, including the three rounds of review that shaped it, is written up in
**[BUILD_NOTES.md](BUILD_NOTES.md)**.

![Demo](../demo/demo.gif)

---

## What this is and who it is for

**The problem.** A school counsellor wants to know which students to sit down
with in the first week of term, before anyone has a mark to look at. By the time
a student's first period grade exists, the moment to intervene has largely
passed.

**What it does.** You describe a student in ordinary language. A local language
model pulls the stated facts out of that sentence, a trained regressor predicts
the final grade on the Portuguese 0 to 20 scale, and the system explains which
of the stated values moved the estimate and by how much.

**What it deliberately does not do.** It never tells you whether a student will
pass. That is not modesty, it is a measurement: across ten random splits the
model beats a predict the mean baseline on grade point error **10 times out of
10**, and on the pass or fail call **only 3 times out of 10**. Since 84.6
percent of students pass, "assume everyone passes" is already an 86 percent
accurate classifier that this model cannot improve on. Shipping a verdict would
dress a majority class guess up as a prediction. There is a test asserting the
application never claims one.

---

## Dataset

**UCI Student Performance**, Portuguese course file. 649 students, 33 columns.
Source: <https://archive.ics.uci.edu/dataset/320/student+performance>

`scripts/prepare_dataset.py` downloads the archive and makes two changes, both
of them decisions rather than cleaning:

**It drops `G1` and `G2`.** These are the first and second period grades, and
`G2` correlates with the final grade at **0.919**. Keeping them gives R² 0.89
and MAE 0.80, against 0.33 and 1.89 without. That model would look excellent and
be worthless, because a counsellor who already has the second period grade does
not need a prediction. Dropping them is what makes the product exist.

**It injects missing values**, seeded, into five columns a counsellor plausibly
would not have on intake day: `Medu`, `Fedu`, `absences`, `Mjob` and `guardian`.
165 cells. The published file is perfectly clean, and a real intake form is not.
This also means a user saying "I do not know the mother's education level" hits
a code path that genuinely exists.

The result is 649 rows and 31 columns, 84.6 percent of students passing.

---

## Setup

```bash
git clone https://github.com/N4D3RI/student-grade-advisor.git
cd student-grade-advisor

python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

python scripts/prepare_dataset.py   # builds data/raw/students.csv
```

**On the data.** The DVC remote is a local path **outside** this repository, so
nothing about it is in Git. A fresh clone therefore has the `.dvc` pointer file
but not the bytes, and `dvc pull` will not find them.

Rebuild the dataset instead:

```bash
python scripts/prepare_dataset.py
```

It downloads from the UCI archive, applies the two documented changes, and
prints whether the result matches the md5 recorded in
`data/raw/students.csv.dvc`. The injection is seeded, so it does, byte for
byte. To use `dvc pull` yourself, point the remote at storage you control:

```bash
dvc remote modify localremote url /path/to/your/dvc-storage
python scripts/prepare_dataset.py && dvc commit -f data/raw/students.csv && dvc push
```

**API keys: none required.** The language model is `Qwen2.5-1.5B-Instruct`
running locally through `transformers`. Copy `.env.example` to `.env` if you
want to point `LLM_MODEL_NAME` at a different Hugging Face model. The first
launch downloads roughly 3GB of weights and caches them.

---

## Usage

```bash
# Train with the default config. Exits non-zero if the model misses a threshold.
python -m src.train --config configs/config.yaml

# Any of the four experiment configs
python -m src.train --config configs/exp_ridge.yaml

# Rank every tracked run and write reports/
python -m src.compare_experiments

# How much of the headline number is the model and how much is the split
python -m src.split_sensitivity --splits 10

# Verify conformal coverage across 20 resplits, per stated-feature bucket.
# The radii themselves are produced by training, not by this script.
python -m src.conformal --config configs/config.yaml --seeds 20

# Permutation importance, which decides what the app asks for when told too little
python -m src.importance --config configs/config.yaml

# Score the LLM feature extraction against 30 labelled queries
python -m src.eval_extraction

# Full test suite
pytest tests/ -v

# The application, at http://localhost:7860
python -m src.app
```

### Docker

```bash
docker build -t student-grade-advisor .
docker run -p 7860:7860 student-grade-advisor
```

The image rebuilds the dataset with `scripts/prepare_dataset.py` and trains the
model at build time, so the container starts ready to answer rather than
training on first request. It does **not** run `dvc pull`: `.dockerignore`
excludes `.git`, DVC will not operate outside a Git repository, and the remote
lives outside the build context anyway.

**Verified, and not verified.** No Docker daemon was available while this was
built, so the image itself has not been built end to end. What *was* verified is
the step most likely to break it: the pinned requirements were resolved and
installed into a clean Python 3.13 virtual environment from the CPU wheel index,
the full test suite was re-run there (45 passed), and training reproduced MAE
1.8527 exactly. The dependency conflict that would otherwise have broken the
build was found this way and fixed by pinning `pandas==2.3.3`. Saying the image
is proven to build would be a claim I have not earned.

### Talking to it

Describe a student in whatever detail you have. Everything you do not state is
filled with the value a typical student in the data has, and the interface
tells you how many features that was.

> *"She is 17, has failed two classes before, studies less than two hours a
> week, missed about 12 days last year and does not want to go on to higher
> education."*

| feature | stated | typical | effect on the estimate |
| --- | --- | --- | --- |
| failures | 2 | 0 | **-0.60** grade points |
| absences | 12 | 2 | -0.26 |
| higher | no | yes | -0.18 |
| studytime | 1 | 2 | -0.04 |

Predicted final grade **9.0 out of 20**, 90 percent prediction interval 5.4 to
12.7, from 5 of 30 features stated. State fewer and the interval widens, because
the radius is calibrated per stated-feature bucket.

Ask it something outside its scope and it says so rather than building a
prediction entirely out of typical values. The demo above shows both paths.

---

## Architecture

```
user sentence
     |
     v
  LLM extraction            Qwen2.5-1.5B-Instruct, local
     |                      proposes {feature: value}
     v
  JSON salvage              brace matching parser, survives fences and prose
     |
     v
  schema validation         coerce, bin or REJECT with a reason
     |                      nothing is ever guessed
     v
  impute the rest           typical value per feature, count reported
     |
     v
  trained pipeline          ColumnTransformer + RandomForestRegressor
     |                      loaded from MLflow by run id
     v
  driver computation        leave one feature at typical counterfactuals
     |
     v
  LLM explanation           phrases figures it was given
     |
     v
  verification gate         discard prose containing an unsupported number
     |                      fall back to a deterministic template
     v
  answer + driver table
```

**The rule the whole design turns on: the language model never produces a number
that reaches the user.** It proposes feature values, which a schema validator
decides on, and it phrases an explanation whose every figure the pipeline
computed. It is a reader and a writer, never a calculator.

Three consequences worth calling out.

**Rejection beats guessing.** An out of range value or an unknown category is
dropped, recorded with a reason, shown to the user, and treated as missing. An
imputed median is honest; an invented category is not.

**Drivers are measured, not asserted.** For each stated feature, the pipeline
substitutes the typical value, predicts again, and reports the shift. That is
this model's real sensitivity to that value for this student, not a global
importance score and not the language model's opinion.

**The interval has a guarantee, and it is calibrated on the model that is
actually served.** The band is a 90 percent **split conformal prediction
interval**. `src/train.py` holds 130 students out of training, fits the
pipeline on the remaining 389, and measures that pipeline's absolute residuals
on the held out set. The conformal quantile of those residuals is the radius.
Model and radii are logged together, and `src/compare_experiments.py` copies
the winning run's radii into `reports/conformal.json`, so the application can
only ever serve a model beside the numbers measured against it.

**The radius depends on how much the user stated.** A row that is nine tenths
imputed is more uncertain than a complete one, so calibration simulates that
masking: calibration rows are reduced to k stated features, the rest filled
with the typical values from the training split, and a radius is measured per
bucket. Which features get "stated" is drawn with weight decaying by
permutation importance rank, because the application asks for informative
features and real users do not volunteer the ones the model ignores.

| features stated | radius | interval width | coverage over 20 resplits |
| --- | --- | --- | --- |
| 3 | 4.22 | 8.44 | 90.4% |
| 5 | 3.68 | 7.37 | 89.8% |
| 8 | 3.64 | 7.29 | 90.0% |
| 12 | 3.55 | 7.10 | 89.4% |
| 20 | 3.35 | 6.71 | 89.4% |
| 30 | 3.44 | 6.87 | 89.5% |

Coverage sits between 89.4% and
90.4% in every bucket against a 90
percent target, with no assumption about the error distribution and none about
the model. Reproduce with `python -m src.conformal --seeds 20`.

Holding a calibration set out of training costs **0.012 grade points of MAE**,
measured over twelve splits. That is the whole price of an interval that means
something.

**Too little input gets a question, not an answer.** Predicting from one stated
feature means imputing twenty nine and presenting the result as though it were
about this student. The gate in `src/sufficiency.py` requires at least three
stated features and at least one the model is actually sensitive to, where
"sensitive" is measured by permutation importance rather than asserted. Eight
of the thirty features cost nothing at all when shuffled. When the gate fails,
the application asks for the most informative missing features, in measured
order.

**Numbers are checked.** Every figure in the generated prose is matched against
the figures supplied. Anything unsupported discards the whole response in favour
of a deterministic template that is correct by construction. It fires: during
testing the model called a 12.6 estimate "below average" against a cohort mean
of 11.9, and the gate caught it.

**Preprocessing is one fitted object.** Imputation, scaling and one hot encoding
live in a single `ColumnTransformer` saved with the model. Training and serving
run the same object, so there is no second implementation to drift. That matters
more than usual here, because the values reaching the model were parsed out of a
sentence by an LLM, and one unreliable translation step in the chain is enough.
`handle_unknown="ignore"` on the encoder is load bearing for the same reason: a
user can always name a category the training data never saw.

---

## Results

Five configurations, all logged to MLflow with hyperparameters, data version,
five metrics and the serialized pipeline. Backend is SQLite, because the MLflow
file store is deprecated in 3.x.

| run | model | MAE | RMSE | R² | pass acc | gate |
| --- | --- | --- | --- | --- | --- | --- |
| **baseline_random_forest** | random forest | **1.889** | 2.546 | **0.327** | 0.854 | pass |
| ridge_regression | ridge | 1.980 | 2.685 | 0.252 | 0.823 | pass |
| gradient_boosting_shallow | gradient boosting | 2.048 | 2.723 | 0.231 | 0.846 | pass |
| counselor_lite_subset | random forest, 14 features | 2.052 | 2.688 | 0.250 | 0.823 | pass |
| neural_network_small | MLP 64/32 | 2.073 | 2.750 | 0.215 | 0.831 | pass |
| *predict the mean* | *baseline* | *2.335* | *3.105* | *-0.000* | *0.869* | |

Every model trains on 389 students, calibrates its interval on a held out 130,
and is measured on a further 130 it has never seen in any capacity.

Reproduce with `python -m src.compare_experiments`, which queries MLflow through
`mlflow.search_runs()` and writes `reports/experiment_comparison.{csv,md}` and
`reports/best_run.json`.

**Best model: `baseline_random_forest`.** It wins on the primary metric, MAE,
and on R², and ties the best pass accuracy. MAE is primary rather than R²
because it is denominated in grade points, so "off by 1.89 on a 0 to 20 scale"
is a sentence a counsellor can act on. Every run is logged beside a predict the
mean baseline of 2.335, because on a dataset this small that is a lower bar than
it sounds.

### Three findings

**The headline number is partly the split.** A 20 percent test set is 130
students. Across ten random splits, MAE ranges 1.70 to 2.28 and
**R² ranges 0.217 to 0.378**, mean 0.269. The 0.327 in the table
above is one draw. Quoting it alone would be quoting a single split, so
`src/split_sensitivity.py` exists and the range is what should be believed. It
uses the same three way split the served model does, so it describes the model
that ships rather than a better resourced one.

**The model cannot beat "everyone passes" on the pass or fail call.** 10 of 10 splits beat
the baseline on MAE, 3 of 10 on pass accuracy. This is the finding that set the
product constraint described at the top, and it only surfaced because
`pass_accuracy` was logged as a fourth metric nobody asked for.

**Ridge is within 0.1 MAE of a 400 tree forest.** A linear model on 58 encoded
features nearly matches the ensemble, which is what a genuinely weak signal
looks like. The strongest single correlation with the target is `failures` at
about -0.39 and nothing else clears 0.25. A model reporting R² of 0.9 on this
data is reading a column it should not have.

### How well does the LLM actually extract features?

Measured, not asserted. `eval/extraction_cases.json` holds **30 naturally
worded queries** with the feature values a careful human would pull out, 92
expected values in all, including raw quantities where the schema stores codes,
negations, hedges, and three queries that are not about a student at all.

```
python -m src.eval_extraction
```

| metric | value |
| --- | --- |
| precision | **90.2%** of the values it produced were right |
| recall | **80.4%** of the values present were found |
| F1 | 85.1% |
| hallucination rate | 7.3% |
| fully clean queries | 14/30 |

Precision matters more than recall here, and the gap between them is the design
working as intended. A missed value is imputed and the interface says so. An
invented one is a number the user never gave, presented as though they had. The
schema validator is what keeps precision high: it rejects rather than guesses.

The 6 invented values were mostly `famrel` and `sex`, the model
inferring a pronoun or a plausible default. The 2 wrong values were
both `studytime`, where the user states hours and the schema stores a 1 to 4
code.

### Testing

**65 tests, under 10 seconds, all passing.** Run on every push by
`.github/workflows/ci.yml`, which also rebuilds the dataset, checks its hash
against the tracked version, retrains, and fails the build if the model misses
the thresholds in `configs/config.yaml`.

- **14 preprocessing tests.** Imputation fills every gap, the median is the
  right value (checked by hand), every function leaves its input untouched, bad
  arguments raise, scaled numerics come out at zero mean and unit variance, and
  an unseen category degrades rather than raising.
- **7 data validation tests.** These test the dataset, not the code. The
  important one asserts `G1` and `G2` are absent, because if either reappears
  upstream every metric here becomes meaningless.
- **5 model tests.** Predictions are float, correctly shaped, and inside the 0
  to 20 grade scale. The model beats predicting the mean. The pipeline imputes
  rather than raising on incomplete rows. The threshold gate accepts and rejects
  in both directions.
- **22 interface tests** (`test_interface.py`). Schema coercion, JSON salvage, the verification gate,
  the refusal paths, the insufficient input path, an assertion that the
  interval is labelled as conformal rather than "typical", and an assertion
  that the response never claims a pass or fail. The language model and the
  trained model are both stubbed, so the suite needs no 3GB download and no
  MLflow database.
- **17 gate and interval tests** (`test_sufficiency.py`, `test_conformal.py`). That one stated feature is never enough, that
  features the model ignores do not count toward the threshold, that the
  clarifying message names what is missing and contains no prediction, and that
  the conformal radius satisfies its coverage guarantee including the finite
  sample correction. Four more pin the second round of fixes: that the radius
  widens as the user states less, that the lookup rounds down to a calibrated
  bucket rather than up, that masking keeps exactly k stated values, and that
  the calibration set is disjoint from the training set.

---

## Reflection

**What I learned.** The thing I will carry out of this is that *leakage is
usually a product question in disguise*. Everyone knows not to train on the
answer. What was not obvious until I asked when the prediction actually gets
used is that the test is the same either way: any feature that would not exist
at the moment of use is out, regardless of how much it helps. Dropping `G1` and
`G2` cost 0.56 R² and is the only reason the thing is worth building.

Second: **a metric nobody asked for found the most important result.**
`pass_accuracy` was added out of curiosity and it is what revealed that the
model adds nothing to the decision a counsellor would actually make. If I had
reported the three required metrics and stopped, I would have shipped a pass or
fail verdict and been wrong.

**What was challenging.** Getting a 1.5 billion parameter model to write about
numbers without mangling them. It took four rounds, each from a real failure:
it inverted a comparison ("fewer failures" when there were more), it summed four
figures and got the total wrong, it read ordinal codes as hours, and extra weak
drivers gave it more to garble. Each fix moved work out of the model and into
the pipeline, which is the general lesson: *if a deterministic component can
compute it, do not ask a small language model to.*

The verification gate came out of accepting that prompting had hit its limit.

**What I would improve with more time.**

1. **The explanation model.** Extraction works well locally; phrasing does not.
   The gate catches numeric errors but not qualitative ones, and one response
   still described a student who does not want higher education as having "a
   desire to pursue further education". Every number in it was legitimate. The
   honest fix is a larger model for the phrasing step, keeping extraction local.
2. **A held out validation set for threshold tuning.** Right now the thresholds
   in `configs/config.yaml` were set by looking at test results, which is a mild
   form of the leakage this project is otherwise careful about.
3. **An interval that adapts to the student, not just to how much was said.**
   The radius now varies with the number of stated features, but within a
   bucket it is the same for everyone, because the score function is the plain
   absolute residual. Normalizing by an estimate of local difficulty would give
   confident predictions narrower bands and uncertain ones wider.
4. **Multi turn clarification.** The gate asks for missing features once. A
   real conversation would accept the answer, re-check, and ask again until it
   had enough, rather than requiring the user to restate everything in a single
   message.

### What the first review caught

The first submission was returned with four issues, all fair, all fixed:

| issue | fix |
| --- | --- |
| The DVC remote was committed, so the data was in Git after all | Remote moved outside the repository; `scripts/prepare_dataset.py` rebuilds the tracked file and verifies its md5 |
| The app predicted from a single stated feature | `src/sufficiency.py` gate, with the threshold set by measured importance, and the app asks instead |
| MAE presented as a "typical range" | Replaced with a split conformal prediction interval, coverage measured at 89.5 percent against a 90 percent target |
| The Dockerfile ran `dvc pull` without `.git` present | Build step now rebuilds the dataset from source, no DVC and no Git needed |

Two suggestions were worth taking as well: GitHub Actions now runs the tests
and reproduces the pipeline on every push, and the LLM extraction is scored
against 30 labelled queries rather than described in prose.

A second review caught two more, both about the gap between how the interval
was calibrated and how the model is served:

| issue | fix |
| --- | --- |
| The interval was calibrated on a model fitted to 389 rows while the app served a different model fitted to 519, calibration set included | Calibration moved inside `src/train.py`. The served pipeline is the calibrated pipeline, and its radii are logged with it and copied to `reports/conformal.json` by the comparison script |
| The interval was calibrated on complete rows while the app predicts from as few as three stated features | Radii are calibrated per stated-feature bucket, by simulating that masking on the calibration set. The radius runs from 4.22 at three stated features down to 3.44 at thirty |

The second one had a quieter companion: the typical values used to fill unstated
features were computed from the whole dataset, so test rows influenced what the
application imputed. They now come from the training split and travel with the
model.

---

## Repository layout

```
.github/workflows/  CI: tests, then a full pipeline reproduction
configs/            YAML configs: one default plus four experiments
data/               DVC tracked. Not in Git; the .dvc pointer is
demo/               Screen recording of the application, GIF and MP4
eval/               30 labelled queries for scoring feature extraction
notebooks/          EDA: the leakage measurement and the split sensitivity
reports/            Generated: experiment ranking, coverage, importance, eval
scripts/            One time dataset preparation
src/
  config.py              Config loading and validation
  data.py                Loading, splitting, data versioning, leakage guard
  preprocess.py          Imputation, encoding, the fitted ColumnTransformer
  evaluate.py            Metrics, baseline, threshold gating
  schema.py              Feature schema: prompt, validation and tests in one place
  train.py               Training, MLflow logging, conformal calibration
  compare_experiments.py mlflow.search_runs() ranking
  conformal.py           Split conformal intervals, masked calibration, coverage
  importance.py          Permutation importance, ranks what to ask for
  split_sensitivity.py   Variance across random splits
  sufficiency.py         Decides whether enough was said to be worth predicting
  llm.py                 Extraction, explanation, verification gate
  predict.py             Model loading, imputation, driver counterfactuals
  app.py                 Gradio interface
  eval_extraction.py     Scores the LLM feature extraction
tests/
  test_preprocess.py       14 unit tests
  test_data_validation.py   7 dataset tests, including the leakage guard
  test_model.py             5 model tests
  test_interface.py        22 interface tests, model and LLM stubbed
  test_sufficiency.py       9 tests for the insufficient input gate
  test_conformal.py         8 tests for the prediction interval
BUILD_NOTES.md      How this was built, and what three rounds of review caught
Dockerfile          Builds data, trains, and serves the app
.env.example        Optional settings. No credentials are required
```

---

## Environment notes

Three things cost real time and are worth recording.

**MLflow 3.x deprecates the file store.** `file:./mlruns` raises unless
`MLFLOW_ALLOW_FILE_STORE=true`. This project uses `sqlite:///mlflow.db`.

**MLflow 3.x serializes sklearn models through skops**, which refuses to write
types it cannot prove safe. Tree ensembles and the MLP each need their internal
types named explicitly in `skops_trusted_types`, and the list differs per model
family.

**`gradio` 6 and `transformers` 4 cannot coexist.** Gradio 6 requires
`huggingface-hub >= 1.16`, transformers 4.x requires `< 1.0`. Pinned
`gradio==5.50.0` with `huggingface-hub==0.36.2`. Gradio 5 also caps `pandas` below
3.0, which is why `pandas==2.3.3` is pinned rather than the current release.
