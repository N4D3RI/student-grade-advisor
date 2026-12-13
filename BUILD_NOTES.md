# Capstone build notes

A running record of how this project was built and why each decision went the
way it did, written so the process can be repeated rather than copied.

Format follows the course notes: concept first, then the code, then the part
that connects to something larger or that would have bitten us.

---

# Part 0: Reading the rubric before touching data

Before choosing anything, the point allocation:

| category | points |
| --- | --- |
| LLM Interface | 30 |
| Documentation and Structure | 20 |
| Data and Model Quality | 20 |
| Experiment Tracking | 15 |
| Testing | 15 |

**The model is worth 20. The natural language layer on top of it is worth 30.**
The brief says outright that the model "can be simple."

That inverts the normal way of picking a dataset. The question is not "what is
interesting to model" but **"what can a human say out loud?"** The LLM has to
turn a sentence into a feature vector, so features that no person knows about
themselves make the interface theatre.

That one observation eliminated three of the brief's own suggestions:

- **Wine Quality.** Their example query is "I have a red wine with 7.4 acidity,
  0.7 volatile acidity." Those are lab assay values. Nobody speaks them.
- **CIFAR-10 and IMDB.** Both collapse the interface to one gesture, upload an
  image or paste a review. There is nothing to parse, so the 8 points for
  feature extraction have no work to do.

**Lesson worth keeping: read the grading table before the dataset list.** The
rubric tells you what the project actually is.

---

# Part 1: Dataset and the leakage trap

## The dataset

UCI Student Performance, Portuguese course file. 649 rows, 33 columns.

Downloaded from the archive inside `scripts/prepare_dataset.py` rather than
committed, so a clean clone can regenerate the tracked artifact from source.
The archive is a zip containing a second zip, which is why the fetch looks like
this:

```python
outer = zipfile.ZipFile(io.BytesIO(urlopen(SOURCE_URL).read()))
inner = zipfile.ZipFile(io.BytesIO(outer.read("student.zip")))
return pd.read_csv(io.BytesIO(inner.read("student-por.csv")), sep=";")
```

Note the `sep=";"`. The file is semicolon delimited and quoted. Reading it with
the default comma separator gives one giant column and no error.

## The trap: G1 and G2

The file ships with `G1` and `G2`, the first and second period grades, next to
the target `G3`.

```
correlation of G2 with G3: 0.919
```

Trained both ways, random forest, same split:

| features | R2 | MAE |
| --- | --- | --- |
| with G1 and G2 | 0.892 | 0.80 |
| without them | 0.361 | 1.85 |
| predict the mean | -0.001 | 2.34 |

Keeping them produces a model that looks excellent and is worthless. You would
be predicting a student's final grade from their grade a few weeks earlier.

**The deeper point is not "leakage is bad", which everyone already knows. It is
that leakage is usually a product question in disguise.** A counselor who
already has the second period grade does not need a prediction. The only moment
the prediction is worth anything is at the start of term, before any grade
exists. Dropping the columns is not rubric compliance, it is the definition of
the product.

That reframe is worth doing deliberately on any project: ask *when* the
prediction gets used, and any feature that would not exist at that moment is
out, regardless of how much it helps.

## Guarding it in code

A comment saying "do not add G1 back" is not a guard. This is:

```python
FORBIDDEN_COLUMNS = ["G1", "G2"]

leaked = [c for c in FORBIDDEN_COLUMNS if c in df.columns]
if leaked:
    raise ValueError(f"Leakage: {', '.join(leaked)} present in the dataset.")
```

It runs at the top of `train.py`, and there is a test asserting the same thing
in `tests/test_data_validation.py`. Two places, because training can be run
without the tests and the tests can be run without training.

## Injecting missing values

The published file has **zero** missing cells. The rubric awards 5 points for
preprocessing that handles missing values and 5 more for a test proving the
imputation works.

Injecting them is not cheating as long as the choice is principled. The five
columns picked are ones a counselor plausibly would not have on intake day:

```python
MISSING_PLAN = {
    "Medu": 0.06,      # mother's education, often unknown on intake
    "Fedu": 0.07,      # father's education, unknown more often
    "absences": 0.05,  # prior year count, may not have transferred yet
    "Mjob": 0.04,      # categorical
    "guardian": 0.03,  # categorical
}
```

165 cells, seeded with `np.random.default_rng(18)` so the artifact is
reproducible. Two of the five are categorical on purpose, so the categorical
imputer is exercised rather than sitting unused.

This also feeds the LLM edge case path directly. A user saying "I do not know
the mother's education level" now hits a code path that genuinely exists.

## Reproducibility check

```
$ python scripts/prepare_dataset.py
$ md5sum data/raw/students.csv
ba89713bca6770b05718e8e60cb97436

$ grep md5 data/raw/students.csv.dvc
- md5: ba89713bca6770b05718e8e60cb97436
```

Regenerating from the URL produced a byte identical file to the one DVC is
tracking. That is the whole point of seeding the random number generator.

---

# Part 2: Preprocessing, and why it is one object

## The concept

Two rules drive the whole module.

**Every function returns a new dataframe.** None mutate their input. Silent
mutation is the bug that makes a notebook give a different answer the second
time you run the cell. There is a test for this on each function:

```python
def test_handle_missing_values_does_not_modify_its_input(toy_frame):
    before = toy_frame.copy(deep=True)
    handle_missing_values(toy_frame)
    pd.testing.assert_frame_equal(toy_frame, before)
```

**The fitted transformer is one object.** Imputation, scaling and one hot
encoding all live inside a single `ColumnTransformer` that is fitted on the
training split and saved with the model as one artifact.

```python
return ColumnTransformer(
    transformers=[
        ("numeric", Pipeline(numeric_steps), numeric),
        ("categorical", Pipeline(categorical_steps), categorical),
    ],
    remainder="drop",
)
```

## Why that matters more here than usual

This is the fix for **training and serving skew**. Cleaning code written once
in a training script and again in a serving path are two implementations of one
description, and they drift apart silently. One object means there is nothing
to drift.

It matters more on this project than on a normal one, because the values
reaching the model at serving time were parsed out of an English sentence by an
LLM. There is already one unreliable translation step in the chain. Adding a
second one, in the form of hand written preprocessing in the app, would make
failures impossible to attribute.

## The detail that is load bearing

```python
OneHotEncoder(handle_unknown="ignore", sparse_output=False)
```

`handle_unknown="ignore"` is usually a nicety. Here it is required. The LLM can
always parse a user's text into a category the training data never contained
("my mum is an astronaut"). Without it, one unexpected string raises at
inference time. With it, that category degrades to all zeros, which is the
correct behaviour: the model has no information about astronauts.

There is a test for exactly this:

```python
def test_preprocessor_survives_an_unseen_category(sample):
    novel.loc[novel.index[0], "Mjob"] = "astronaut"
    assert fitted.transform(novel).shape == (1, ...)
```

## Sentinel over mode

Categorical gaps are filled with the string `"Unknown"`, not the most common
category.

"We do not know who the guardian is" is itself information. Filling it with
"mother" because mother is most common invents a fact. The one hot encoder then
gives `Unknown` its own column, so the model can learn whether not knowing
correlates with anything, which on intake data it often does.

## A pandas 3 gotcha

`select_dtypes(include="number")` does **not** match boolean columns, and
`pd.get_dummies` returns booleans. So encoded output looked categorical to the
type inference, and re-encoding it would have doubled every column. Fix:

```python
numeric = X.select_dtypes(include=["number", "bool"]).columns.tolist()
```

Booleans are already 0 and 1, so treating them as numeric is correct anyway.

---

# Part 3: Metrics, and picking the right primary one

Three metrics are required. Four are logged, and the fourth is the interesting
one.

```python
"mae":           # grade points of average error
"rmse":          # same units, punishes large misses harder
"r2":            # share of between student variance explained
"pass_accuracy": # threshold the prediction at 10, how often is the call right
```

**MAE is primary, not R2.** MAE is in grade points on a 0 to 20 scale, so
"off by 1.85" is a sentence a counselor understands. R2 answers a different
question and is reported alongside.

`pass_accuracy` is not in the rubric. It was added because it is the metric the
*product* cares about, and adding it is what produced the most important finding
in the project. See Part 5.

## Always log a baseline

```python
def baseline_metrics(y_train, y_test):
    prediction = np.full(len(y_test), float(np.mean(y_train)))
    return compute_metrics(y_test, prediction)
```

Predicting the training mean for every student scores MAE 2.34. Every model is
logged next to that number. On a small dataset this is a lower bar than it
sounds, and a model that cannot clear it has not earned its complexity.

## Thresholds in both directions

Sprint 17's gate assumed higher is better. Here MAE is a maximum and R2 is a
minimum, so the check needs to know which is which:

```python
lower_is_better = {"mae", "rmse", "mse"}
if name in lower_is_better:
    if value > limit: failures.append(...)
elif value < limit:
    failures.append(...)
```

The MAE ceiling is set at 2.10, below the 2.34 baseline, so a model that has
learned nothing cannot pass the gate.

---

# Part 4: Five experiments

Config driven, one YAML per experiment, nothing hardcoded in `src/`.

| run | model | MAE | RMSE | R2 | pass acc | gate |
| --- | --- | --- | --- | --- | --- | --- |
| baseline_random_forest | random forest | **1.853** | 2.482 | **0.361** | 0.869 | pass |
| ridge_regression | ridge | 1.870 | 2.602 | 0.298 | 0.862 | pass |
| gradient_boosting_shallow | gradient boosting | 1.962 | 2.563 | 0.318 | 0.823 | pass |
| counselor_lite_subset | random forest, 14 features | 2.024 | 2.614 | 0.291 | 0.831 | pass |
| neural_network_small | MLP 64/32 | 2.056 | 2.733 | 0.225 | 0.823 | pass |
| *predict the mean* | *baseline* | *2.341* | *3.107* | *-0.001* | *0.869* | |

Two things worth reading off that table.

**Ridge is within 0.02 MAE of the random forest.** A linear model on 58 encoded
features is nearly as good as a 400 tree ensemble. That is what a genuinely
weak signal looks like: there is not much nonlinear structure to find.

**The 14 feature subset loses only 0.17 MAE.** That run exists to answer a
product question, not a modeling one. If a counselor can state fourteen things
and gets 92 percent of the full model's accuracy, the LLM interface gets much
easier. Worth revisiting when the app is built.

## MLflow 3.x gotchas

Both of these cost time and are worth recording.

**The file store backend is deprecated.** `file:./mlruns` raises outright
unless `MLFLOW_ALLOW_FILE_STORE=true`. Use `sqlite:///mlflow.db`.

**sklearn models serialize through skops**, which refuses to write types it
cannot prove safe to load. Tree ensembles store raw node arrays and land on
that list, so `log_model` needs them named explicitly:

```python
SKOPS_TRUSTED_TYPES = [
    "numpy.dtype",
    "sklearn.tree._tree.Tree",
    "sklearn.neural_network._multilayer_perceptron.MLPRegressor",
    "sklearn.neural_network._stochastic_optimizers.AdamOptimizer",
]
```

The list is model specific. The neural network needed two entries the tree
models did not, and the error only appears when you first log that model type.
Name the specific types rather than opting out wholesale: the check exists
because out of range node indices can crash the process on `.predict()`.

## A DVC parsing bug worth knowing

`data_version()` reads the hash out of the `.dvc` pointer so every run is tied
to a data version. First version checked `line.strip().startswith("md5:")` and
always fell through to the fallback, because DVC writes the hash as a YAML list
item:

```
outs:
- md5: ba89713bca6770b05718e8e60cb97436
```

The leading dash has to come off first. Silent fallbacks like this are the worst
kind of bug: everything kept working, the logged value was still correct, and
the DVC provenance was quietly never being used.

---

# Part 5: The finding that changes the product

`pass_accuracy` was added as a fourth metric out of curiosity. Look at the
table again:

- best model pass accuracy: **0.869**
- predict the mean pass accuracy: **0.869**

Identical. Because 84.6 percent of students pass, predicting the mean grade of
11.91 puts every student above the pass line of 10, and "assume everyone
passes" is already 87 percent accurate on this test split.

One split is not evidence, so `src/split_sensitivity.py` retrains across ten
random splits:

```
MAE            mean 1.967  range 1.728 to 2.255   baseline mean 2.390
R2             mean 0.271  range 0.206 to 0.418
pass accuracy  mean 0.850  baseline mean 0.861

beats baseline on MAE:            10/10
beats baseline on pass accuracy:   4/10
```

**The model reliably reduces grade point error and does not improve the pass or
fail call at all.** It is slightly worse at it on average.

Two consequences.

**For the application.** It must report a predicted grade with its drivers, and
must not report a pass or fail verdict. On that specific decision the model adds
nothing over a coin that always says "pass", and shipping a verdict would be
dressing up a majority class guess as a prediction. This is now a design
constraint on the LLM prompt, not an afterthought.

**For the write up.** The headline R2 of 0.361 came from seed 18. Across ten
splits the range is 0.206 to 0.418. Quoting 0.361 alone would be quoting the
luckiest split available. The README quotes the range.

This is the general lesson: **on a small dataset, run the split sensitivity
before you believe your own headline number.** 130 test rows is small enough
that the seed moves the metric by more than the gap between two models.

---

# Part 6: Tests

26 tests, three groups, 0.8 seconds.

**Preprocessing, 14 tests.** Imputation fills every gap, the median is the
right value (checked by hand: 16, 33, nan, 18, 51 gives (18+33)/2 = 25.5), the
sentinel lands on categoricals, every function leaves its input untouched, bad
arguments raise, encoding produces one column per level, scaled numerics come
out at zero mean and unit variance, and an unseen category does not raise.

**Data validation, 7 tests.** These test the dataset rather than the code. The
important one:

```python
def test_the_period_grades_are_absent(dataset):
    leaked = [c for c in FORBIDDEN_COLUMNS if c in dataset.columns]
    assert leaked == [], f"leakage: {leaked} must be dropped"
```

Plus ordinal features inside their published ranges, which are business facts
from the UCI documentation and not percentiles from this sample, so a violation
is a data incident rather than an outlier.

**Model, 5 tests.** Predictions are float, right shape, and **inside the 0 to 20
grade scale**, which matters because the app hands the number to a user. The
model beats predicting the mean. The pipeline imputes rather than raising on
incomplete rows. The threshold gate both accepts and rejects, in both
directions.

Trained on a 300 row sample so the suite stays under a second. **A test suite
that takes a minute gets skipped by the person in a hurry, and a skipped test
protects nothing.**

---

# Where this stands

Done: data preparation and DVC, preprocessing, training with MLflow, five
experiments, programmatic comparison, split sensitivity, 26 tests.

Next: the Gradio app and the Nebius parsing layer, which is the 30 point half
of the project, then interface tests, the Dockerfile, the README and the demo
recording.

Open design constraints carried forward into the app:

1. Report a predicted grade and its drivers. **No pass or fail verdict.**
2. State uncertainty honestly. MAE is about 2 grade points, and R2 ranges from
   0.21 to 0.42 depending on the split.
3. Handle an unknown feature by imputing and saying so, not by refusing.
4. Consider the 14 feature subset for the conversation even if the 30 feature
   model stays behind it.
