# Student Grade Advisor

[![checks](https://github.com/N4D3RI/student-grade-advisor/actions/workflows/ci.yml/badge.svg)](https://github.com/N4D3RI/student-grade-advisor/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)

Describe a student the way you would to a colleague. Get back an estimated final grade, a range you can trust, and the reasons behind it.

![Overview](docs/overview.png)

School counselors have to decide who to sit down with before anyone has a grade to look at. By the time the first marks arrive, the best window to help has mostly closed. This works in week one, using only background and habits.

**New, in progress:** a [website for high school counselors](web/README.md) that turns grades and attendance files into a short check-in list. It is separate from the demo below.

## See it run

![Demo](demo/demo.gif)

## How it works

```
your sentence > local LLM pulls out the facts > validator checks each one
              > trained model estimates the grade > range and reasons > answer
```

The language model reads and writes. It never does the math. Every number you see comes from the trained model, and if the explanation contains a figure the model did not produce, the app throws that text away and uses a template instead.

* **It asks when it needs more.** Give it one fact and it asks for the next most useful one instead of guessing.
* **The range is calibrated.** The 90 percent interval was tested over 20 fresh splits and held the true grade 89 to 90 percent of the time on average.
* **It runs on your machine.** No API keys, and nothing about a student leaves the computer.

## Results

| | Error, in grade points out of 20 |
| --- | --- |
| Predict the average | 2.33 |
| **This model** | **1.89** |

It beat the average on all 10 random splits. The grade is hard to predict from background alone, so R² is a modest 0.33. The two period grades would push it to 0.89, but a counselor does not have those in week one, so they are out.

Fact extraction, scored on 30 hand labeled descriptions: 90 percent precision, 80 percent recall.

## Run it

```bash
git clone https://github.com/N4D3RI/student-grade-advisor.git
cd student-grade-advisor
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

python scripts/prepare_dataset.py                    # download and build the data
python -m src.train --config configs/config.yaml     # train
python -m src.compare_experiments                    # select the best run
python -m src.app                                    # http://localhost:7860
```

First launch downloads about 3 GB for the language model.

## What it will not do

It will not tell you whether a student passes. On that question it beat "everyone passes" in only 3 of 10 splits, so the app does not pretend to know. Use it to decide who to talk to first, never to label anyone.

## More

* [Full writeup](docs/WRITEUP.md): design decisions, experiments and limits
* [Build notes](docs/BUILD_NOTES.md): how it came together, including what review caught
* `pytest`: 65 tests, run on every push along with a full retrain

**Stack:** scikit-learn, MLflow, DVC, Qwen2.5, Gradio, Docker, GitHub Actions

**Data:** [UCI Student Performance](https://archive.ics.uci.edu/dataset/320/student+performance), Cortez (2008), CC BY 4.0. Code is [MIT](LICENSE).
