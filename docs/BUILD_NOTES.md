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

# Part 7: The LLM layer

## Provider decision

The brief defaults to Nebius AI Studio but says plainly: "You may also use
other providers such as the OpenAI API, Anthropic API, or Hugging Face models
if you prefer."

Chose a **local Hugging Face model**, `Qwen/Qwen2.5-1.5B-Instruct`. No account,
no key, no spend, and a grader can clone the repository and run it without
credentials of their own. That last point is worth more than it sounds for a
portfolio project.

**Memory note:** loading it with the default `float32` killed the process on a
machine with a few GB free. `dtype=torch.bfloat16` halves it and loads in about
a second.

```python
model = AutoModelForCausalLM.from_pretrained(
    name, dtype=torch.bfloat16, low_cpu_mem_usage=True
)
```

## The rule the whole layer is built on

**The LLM never produces a number that reaches the user.**

It does two jobs. It proposes candidate feature values, which a validator then
coerces or rejects. And it phrases an explanation whose every figure was
computed by the pipeline. It is a reader and a writer, never a calculator.

A small model will cheerfully invent a plausible grade if you ask it to
generate one, so it is never asked to.

## Three stages: propose, salvage, decide

```
user text -> LLM -> raw string -> extract_json -> dict -> validate -> ParseResult
```

**Propose.** The system prompt carries the full schema with every encoding, and
three worked examples including one that returns `{}` for an off topic
question.

**Salvage.** `extract_json` is a brace matching parser, not a `json.loads`
call. Small models wrap JSON in prose and markdown fences even when told not
to. A response with no object returns `{}` rather than raising, because "the
model said nothing usable" and "the user stated nothing" should reach the
caller the same way.

**Decide.** `validate` coerces each key against the schema. Nothing is guessed:
a value that cannot be coerced is dropped, recorded with a reason, and treated
as missing.

That last choice is the important one. An imputed median is honest. An invented
category is not.

## Three coercion rules earned by watching it fail

Each of these came from a real failure on a real query, not from imagination.

**1. Raw quantities binned into ordinal codes.** The query said "studies about
5 hours a week" and the model returned `studytime: 5`. The code range is 1 to
4, so strict validation rejected a value the user genuinely stated. Now an out
of range ordinal is reinterpreted as the raw quantity and binned, using edges
the schema already knows:

```python
Feature("studytime", "ordinal", ..., 1, 4,
        raw_bins=(2, 5, 10), raw_unit="hours per week")
```

**2. "No" means zero, but only for counts.** "Never failed a class" and "never
misses school" are extremely common phrasings. `failures: "no"` becomes 0. But
`traveltime: "no"` stays rejected, because "no" says nothing about a travel
time.

**3. Synonyms for coded categoricals.** The schema asks for `F`, the user says
"girl", the model passes "female" through. A lookup table is cheaper and more
reliable than prompting harder.

## Explanations that cannot be invented

An LLM asked "why did the model predict this" produces a fluent answer whether
or not it has any idea. So the drivers are computed from the model and handed
over as facts to phrase.

The method is a **leave one feature at typical counterfactual**. For each
feature the user stated, substitute the value a typical student has, predict
again, measure the shift:

```python
base = self.raw_predict(features)
counterfactual = dict(features)
counterfactual[name] = self.typical[name]
shift = base - self.raw_predict(counterfactual)
```

That shift is this model's real sensitivity to that value **for this student**.
It is not a global feature importance and it is not a guess. For a student with
two past failures it comes out at **-1.31 grade points**, which is a number you
can defend.

## Four rounds of fighting a small model, and what each fixed

This is the part worth studying, because none of it is in a tutorial.

**Round 1. It inverted a comparison.** Given "failures: 2, typical 0" it wrote
"the student has fewer failures". Fix: stop making it infer. The pipeline now
computes the comparison in words and states it:

```python
comparison = "higher than typical" if value > typical_value else ...
```

**Round 2. It did arithmetic and got it wrong.** It summed four shifts and
reported 1.67 when the total was 1.59. Fix: supply the total, and tell it not
to add anything up. **A wrong total is indistinguishable from a right one to
the reader**, which is what makes this worse than an obvious error.

**Round 3. It read ordinal codes as quantities.** "studying less (1 hour vs 2
hours per week)" from codes 1 and 2. Fix: `describe_value` renders codes
through the schema's own scale, so the fact line says "under 2 hours per week",
not "1".

**Round 4. Weak drivers gave it more to garble.** A driver worth -0.13 grade
points is noise, and every extra line is another chance to invert a yes into a
no. Fix: only drivers above 0.10 grade points, at most three, reach the prose.
The interface table still shows every driver with its exact figure, so nothing
is hidden. **The table is authoritative and the prose is a summary.**

## The verification gate

After all four rounds it still occasionally wrote a figure it was not given. So
numbers get checked, because numbers are checkable:

```python
def verify_explanation(text, allowed, tolerance=0.06):
    problems = []
    for token in NUMBER_PATTERN.findall(text):
        value = float(token)
        if not any(abs(value - c) <= tolerance for c in allowed):
            problems.append(f"{value:g} is not a figure it was given")
    return problems
```

Any prose containing an unsupported number is discarded, and a deterministic
template runs instead. The template is plainer and **correct by construction**,
because every clause is assembled from a figure rather than written about one.

This is the same shape as the two gate refusal design in the Sprint 16 RAG
project: **it is cheaper to withhold a fluent answer than to correct a wrong
one after someone has read it.**

Seen firing in testing: the generated prose called a 12.6 estimate "below
average" when the cohort mean is 11.9. The gate caught the unsupported figure,
and the template produced "above the cohort average of 11.9" instead.

## The limitation that is still there, stated honestly

**The gate catches numeric errors. It does not catch qualitative inversions.**

One response still described a student who does **not** want higher education
as having "a desire to pursue further education". Every number in it was
legitimate, so verification passed.

That is a real limit of a 1.5B model writing free prose, and no amount of
prompting removes it. Three honest options:

1. Accept it and say so in the README, keeping the deterministic table as the
   authoritative surface.
2. Use a larger local model, at the cost of image size and latency.
3. Keep local extraction, which works well, and use an API provider for the
   phrasing step only.

Extraction is the 8 point item and the local model does it well. Phrasing is
the other 8 and it does that less well. Worth revisiting before submission.

## Dependency conflict worth recording

`gradio` 6 requires `huggingface-hub >= 1.16`. `transformers` 4.x requires
`huggingface-hub < 1.0`. They cannot both be current, and pip installs the
conflict without stopping you. Pinned `gradio==5.50.0` with
`huggingface-hub==0.36.2`, which coexist.

---

# Where this stands

Done: data preparation and DVC, preprocessing, training with MLflow, five
experiments, programmatic comparison, split sensitivity, the Gradio app with
local LLM extraction and grounded explanation, **45 tests** across
preprocessing, data validation, model and interface.

Still to do: the README, the Dockerfile, the demo recording, and a decision on
the explanation model.

Design constraints that held all the way through:

1. Report a predicted grade and its drivers. **No pass or fail verdict**, in
   the app text, in the prompt, and in a test that asserts it.
2. State uncertainty honestly. The model is about 2 grade points out.
3. An unknown feature is imputed and the count of imputed features is shown.
4. Anything the validator cannot coerce is reported, never guessed.

# Part 8: What the review caught, and the four fixes

The first submission came back with four issues. All four were fair, and three
of them are the kind that only a reader who actually ran the thing would find.
Worth recording in full, because the fixes are more interesting than the
original code.

## 1. The DVC remote was committed, so the data was in Git after all

> "DVC actually stores data on GitHub, which should be avoided. This is because
> you added DVC storage to Git. The idea is the opposite: we don't store any
> information in the repository."

**Correct, and I had reasoned myself into it.** The Sprint 17 brief said both
"a local remote is acceptable" and "a grader should be able to clone and run
`dvc pull`". Those two only reconcile if the remote lives inside the repository,
so that is what I did there and carried here.

But reconciling them that way defeats the entire point. DVC exists so that
large or changing data lives somewhere other than Git while the repository
keeps a pointer. Committing the remote means committing the data in a less
readable form. The pointer file is then decoration.

**The fix:**

```
git rm -r --cached dvc-remote
dvc remote add -d localremote ../dvc-storage -f
```

The remote is now a path outside the repository and gitignored. A fresh clone
gets the `.dvc` pointer and no bytes, which is the correct state.

The obvious objection is that a grader can no longer run `dvc pull`. The answer
is that they never needed to, because the dataset is **regenerable**:
`scripts/prepare_dataset.py` downloads from UCI and applies a seeded
transformation. I added a hash check so the script proves it:

```
md5 ba89713bca6770b05718e8e60cb97436
matches the version tracked in data/raw/students.csv.dvc
```

**The general lesson: if your data is deterministic from a public source, a
build script is a better artifact than a binary blob**, and the `.dvc` pointer
becomes the contract the script is checked against rather than a stand in for
the data.

## 2. It would predict from a single feature

> "Currently, the application can generate a prediction even when the user
> provides only one valid feature. The remaining features are automatically
> filled with default values. This does not fully meet the requirement for
> handling incomplete user input."

This one stung, because I had built the imputation deliberately and tested it,
and still missed what it meant at the interface. Saying "the student is 17"
produced a confident grade with an explanation and a driver table. Twenty nine
of the thirty values were the typical student's. The output was a prediction
about the average student with the age changed, presented as though it were
about theirs.

**Imputation is correct inside the pipeline and wrong as a product default.**
A model must receive a complete row. An application does not have to pretend
one stated fact is enough to produce one.

**The fix** is `src/sufficiency.py`, and the part worth copying is that the
threshold is measured rather than invented. Two rules:

1. At least three features stated.
2. At least one of them in the top eight by **permutation importance**.

Rule 2 is the one that matters. Three features the model is insensitive to are
worth no more than zero, and I had no idea which those were until I measured:

```
failures          0.4561  ###########################
school            0.0902  #####
schoolsup         0.0569  ###
higher            0.0556  ###
age               0.0468  ##
...
8 of 30 features cost nothing when shuffled
```

`failures` is worth five times the next feature and eight features are worth
literally nothing. So when the gate fails, the application asks for the top
missing features **in measured order**, and the language model only phrases
the question.

## 3. MAE is not a prediction interval

> "The application displays a 'Typical range' calculated as the predicted value
> using the MAE. However, MAE does not represent a confidence or prediction
> interval. This range has no established probability of containing the actual
> value."

Completely right and I should have caught it. I had been careful everywhere
else about not implying more certainty than the model had, and then built a
band out of an average error and put it on the screen next to the number. It
reads as a confidence interval. It is not one. **Plus or minus the mean error
has no coverage property at all.**

**The fix** is split conformal prediction, which was the reviewer's own
suggestion and is about twenty lines:

1. Split the training data again, into a fit set and a calibration set.
2. Fit on the fit set, predict the calibration set, take absolute residuals.
3. The radius is the conformal quantile of those residuals.
4. The interval is the prediction plus or minus that radius.

The finite sample correction is the whole trick:

```python
level = np.ceil((n + 1) * (1 - alpha)) / n
radius = np.quantile(residuals, level, method="higher")
```

Taking a plain 90th percentile of n residuals undercovers slightly, because the
new point is a draw the calibration set has not seen. Ranking at
`ceil((n+1)(1-alpha))/n` restores the guarantee.

Measured on test data used for neither fitting nor calibration:

```
target coverage     90%
radius              plus or minus 3.44 grade points
across 20 seeds: mean 89.5%, range 79.2% to 95.4%
```

**89.5 percent against a 90 percent target, and that is with no assumption
about the error distribution and no assumption about the model.** That is the
appeal of conformal: the guarantee is distribution free.

Note the honest cost. The old band was plus or minus 1.97. The real one is plus
or minus 3.44, nearly twice as wide. The old number was not just unjustified,
it was **flattering**, and that is the usual direction for this kind of error.

## 4. The Dockerfile would not have built

> "The .dockerignore file excludes the .git directory, but the Dockerfile
> executes dvc pull. Since DVC expects a Git repository by default, the absence
> of the .git directory may cause the Docker build to fail."

This is the issue I am most glad someone found, because I had flagged in the
README that the image was never built and verified only the pip resolution
step. The reviewer read the Dockerfile and found the failure by reasoning,
which is what I should have done.

The chain: `.dockerignore` excludes `.git`, DVC refuses to run outside a Git
repository, and `apt-get install git` installs the binary without creating a
repository. The build would have failed at `dvc pull`.

**The fix** removes the dependency rather than working around it. The image
runs `scripts/prepare_dataset.py`, which needs neither Git nor DVC and produces
the identical file. Also drops the `git` install, making the image smaller.

**Lesson: "I verified the risky step" is not the same as "it works."** I checked
the dependency resolution because that is what usually breaks, and the actual
break was three lines further down.

# Part 9: The two suggestions, both taken

## GitHub Actions

Two jobs, `test` then `pipeline`, the second depending on the first.
`pipeline` rebuilds the data, asserts the hash matches the tracked version,
trains, ranks the experiments, recalibrates the conformal interval and
recomputes importance. The threshold gate in `src/train.py` still fails the
build on a bad model.

The hash assertion is the useful part: the build fails if the regenerated data
differs from what the `.dvc` pointer records, which is the one way the
reproducibility claim could quietly stop being true.

## Measuring the extraction, instead of describing it

> "The existing tests ... do not adequately evaluate the LLM's ability to
> accurately extract features from natural language input."

Fair, and I had written exactly this in my own reflection as a known gap. The
deterministic parts were well tested and the one component that can drift was
not tested at all.

`eval/extraction_cases.json` holds 30 naturally worded queries with ground
truth, 92 expected values, including raw quantities the schema stores as codes,
negations, hedges and three queries that are not about a student.

Scored per field rather than per query, because per query hides the detail:

```
precision        90.2%   of what it produced, how much was right
recall           80.4%   of what was there, how much it found
F1               85.1%
hallucination     7.3%
exact queries    14/30
```

**The gap between precision and recall is the design working.** A missed value
is imputed and the interface says so. An invented value is a number the user
never gave, presented as though they had. The schema validator is what keeps
precision 10 points above recall: it rejects rather than guesses.

The errors are informative. Both wrong values were `studytime`, where the user
says hours and the schema stores a 1 to 4 code, which is the exact seam the raw
quantity binning was built for and apparently does not cover every phrasing.
The invented values were mostly `famrel` and `sex`, the model filling in a
plausible default or inferring a pronoun.

**A measured 90.2 percent with a named failure mode is worth more than a
paragraph saying extraction works well.**

---

## Where this stands

Four review issues fixed, two suggestions taken, **61 tests** passing,
GitHub Actions running the pipeline on every push, and a demo re-recorded
against the fixed application showing the clarifying question and the
calibrated interval.

# Part 10: The second review, and why both points were about the same gap

> **A note on the numbers in Parts 1 to 7.** Those were measured before this
> change, when every model trained on all 519 training rows. From here on the
> served model trains on 389 and calibrates on a held out 130, so MAE moves
> from 1.853 to 1.889 and R2 from 0.361 to 0.327. The earlier figures are left
> as they were recorded rather than quietly rewritten, because the point of
> these notes is the sequence of decisions, not a tidy final state. The README
> carries the current numbers.


Two issues came back, and they look like separate nitpicks until you notice
they are the same mistake twice: **the thing I calibrated was not the thing I
served.**

## 1. Calibrating one model and serving another

> "The prediction interval is calibrated using a model trained on 389
> observations, whereas the application uses a different model trained on 519
> observations, including the calibration set."

Exactly right, and it is worth being clear about how bad it is, because it is
worse than it first sounds.

`src/conformal.py` fitted its own throwaway model on a 389 row fit split, took
residuals on the held out 130, and derived a radius. Meanwhile `src/train.py`
trained the production model on all 519 and logged that one, and the app loaded
it. So:

**The residuals described a model nobody runs.** Two different fits, different
trees, different errors. The radius was measured against a stranger.

**And the served model had already seen the calibration points.** Those 130
rows were in its 519. Had I calibrated the served model on them, its residuals
there would have been optimistically small, because a random forest fits its
training data far better than new data. The interval would have been too narrow
and the coverage claim false.

Conformal prediction has one requirement: **the calibration residuals must come
from the same fitted model, on data it has never seen.** I had broken both
halves.

### The fix, and what it costs

Calibration moved inside `src/train.py`. Each run now splits three ways:

```
649 students -> 389 fit / 130 calibrate / 130 test
```

Fit on 389, calibrate on 130, measure on a further 130. Model and radii are
logged to the same MLflow run, and `compare_experiments` copies the winning
run's `conformal.json` into `reports/`. The application cannot now load a model
without the numbers measured against that exact model.

**Before writing any of it I measured what holding a calibration set out
costs**, because if it were expensive the right answer would be CV+ or
jackknife+ instead, which recover the data at the cost of complexity:

```
mean MAE trained on 519: 1.9804
mean MAE trained on 389: 1.9926
cost: 0.0122 grade points, over twelve splits
```

A hundredth of a grade point. There was no case for anything cleverer.

**Worth internalizing: measure the cost of the correct approach before
reaching for the clever one that avoids the cost.** I nearly reached for CV+
on instinct.

## 2. Calibrating on complete rows and serving masked ones

> "The prediction interval is calibrated using all 30 features, while the
> application allows predictions based on as few as three features."

This is the subtler one and I think the better catch. The sufficiency gate I
added in the previous round *created* this problem: by letting users state as
few as three features and imputing twenty seven, I made the serving
distribution different from the calibration distribution.

A row that is nine tenths typical values is **more uncertain** than a complete
one. One radius for both is wrong in both directions at once: too narrow for
the sparse case, too wide for the complete one.

### Calibrating under the masking the app actually produces

For each bucket k in 3, 5, 8, 12, 20, 30, every calibration row is reduced to k
stated features, the rest filled with the training split's typical values,
exactly as `GradePredictor.build_row` does at serving time. Residuals are
collected per bucket and a radius derived for each.

Measured over 20 resplits, against a 90 percent target:

| stated | radius | coverage |
| --- | --- | --- |
| 3 | 4.54 | 90.4% |
| 5 | 4.32 | 89.8% |
| 8 | 4.21 | 90.0% |
| 12 | 4.09 | 89.4% |
| 20 | 4.01 | 89.4% |
| 30 | 4.08 | 89.5% |

**Coverage holds in every bucket and the radius widens as the user says less**,
which is the behaviour you want and which a single radius cannot express.

### One judgement call worth defending

Which features count as "stated" in the simulation is not obvious. Drawing
uniformly at random would be simplest, and wrong: the application *asks* for
the features that move the model most, so real stated sets skew informative.
Simulating users who volunteer `nursery` and `famsize` would overstate
uncertainty at every bucket.

So the draw is weighted, with weight decaying by permutation importance rank
and a small floor for unranked features, since a user can always mention
something nobody asked for:

```python
weights = [1.0 / (rank[name] + 1) if name in rank else 0.05 for name in columns]
```

This is a modelling assumption, it is documented, and the alternative is
defensible too. Pretending there was no choice would be the dishonest option.

### A performance detail that mattered

The first version of the masking looped over rows in Python. Twenty seeds times
six buckets times 260 rows times eight draws is about 250,000 row masks, and it
was still running after six minutes. The Gumbel top-k trick does weighted
sampling without replacement for the whole frame at once:

```python
keys = np.log(weights)[None, :] + rng.gumbel(size=(n_rows, n_cols))
kept = np.argpartition(-keys, kth=k - 1, axis=1)[:, :k]
```

Twenty seeds now take under three minutes. Worth knowing: **perturbing log
weights with Gumbel noise and taking the top k is exactly equivalent to k
successive weighted draws**, and it vectorizes.

## The quieter bug the second point uncovered

Chasing the masking, I found that `typical_row` computed the imputation values
from the **whole dataset**, test rows included. Not a large leak, medians and
modes over 649 rows, but the application was imputing with values that had seen
the test set.

They now come from the training split and are saved inside the run's
`conformal.json`, so the imputation values, the radii and the model all travel
together as one artifact. Nobody flagged this one.

**The pattern across both rounds of review: every finding was a gap between how
something was measured and how it is used.** Leakage in round one was features
that exist at training time and not at prediction time. Both findings here were
a model calibrated under conditions it is never served under. Same question in
three costumes: *is the thing you measured the thing you ship?*

---

## Where this stands

Second review addressed, **65 tests** passing, conformal coverage holding
between 89.4 and 90.4 percent across six stated-feature buckets and twenty
resplits, and the served model is the calibrated model by construction rather
than by coincidence.
