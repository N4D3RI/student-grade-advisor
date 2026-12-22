"""Interface tests.

None of these load the language model. A test suite that downloads 3GB and
takes four minutes is a test suite nobody runs, so the LLM is stubbed and what
gets tested is the logic around it: the schema coercion that decides what the
model's output is allowed to mean, the JSON salvage, the verification gate, and
the end to end path with a fixed parse.

That split is deliberate. The parts worth testing are the deterministic ones.
"""
from __future__ import annotations

import pytest

from src.llm import (
    extract_json,
    template_explanation,
    verify_explanation,
)
from src.schema import coerce_value, describe_value, validate


# --- parsing the model's output -------------------------------------------

def test_extract_json_handles_a_markdown_fence():
    assert extract_json('Sure!\n```json\n{"age": 17}\n```\nhope that helps') == {
        "age": 17
    }


def test_extract_json_handles_prose_around_the_object():
    assert extract_json('Here you go: {"age": 16, "sex": "M"} done') == {
        "age": 16, "sex": "M",
    }


def test_extract_json_returns_empty_when_there_is_no_object():
    assert extract_json("I am not sure what you mean.") == {}


def test_extract_json_returns_empty_on_malformed_json():
    assert extract_json('{"age": 17,,}') == {}


# --- validating what it said ----------------------------------------------

def test_natural_language_values_are_coerced_to_codes():
    assert coerce_value("sex", "female") == ("F", None)
    assert coerce_value("address", "rural") == ("R", None)
    assert coerce_value("higher", "yeah") == ("yes", None)


def test_a_count_of_none_becomes_zero_only_where_that_makes_sense():
    assert coerce_value("failures", "no") == (0.0, None)
    assert coerce_value("absences", "never") == (0.0, None)
    # "no" says nothing about a travel time, so it must not become zero.
    value, reason = coerce_value("traveltime", "no")
    assert value is None and reason is not None


def test_a_raw_quantity_is_binned_into_its_ordinal_code():
    """A user says "about six hours a week" and the model passes 6 straight
    through. 6 is outside the 1 to 4 code range, so it is read as hours."""
    assert coerce_value("studytime", 6) == (3, None)
    assert coerce_value("studytime", 12) == (4, None)
    assert coerce_value("traveltime", 45) == (3, None)


def test_an_unknown_category_is_rejected_rather_than_guessed():
    value, reason = coerce_value("Mjob", "astronaut")
    assert value is None
    assert "not one of" in reason


def test_an_out_of_range_value_is_rejected():
    value, reason = coerce_value("goout", 9)
    assert value is None
    assert "above the maximum" in reason


def test_validate_separates_what_it_kept_from_what_it_refused():
    result = validate({"age": 17, "goout": 99, "Mjob": "astronaut", "sex": "girl"})
    assert result.features == {"age": 17.0, "sex": "F"}
    assert set(result.rejected) == {"goout", "Mjob"}
    assert len(result.missing) == 28


def test_an_empty_extraction_leaves_every_feature_missing():
    result = validate({})
    assert result.features == {}
    assert len(result.missing) == 30


def test_ordinal_codes_are_described_in_human_terms():
    """The model reads 1 and 2 as hours unless told what they mean."""
    assert describe_value("studytime", 1) == "under 2 hours per week"
    assert describe_value("studytime", 3) == "5 to 10 hours per week"


# --- the verification gate -------------------------------------------------

def test_verification_accepts_prose_that_only_uses_given_figures():
    assert verify_explanation("The estimate is 8.9 out of 20.", [8.9, 20.0]) == []


def test_verification_catches_an_invented_figure():
    problems = verify_explanation(
        "The estimate is 8.9 out of 20, about 1.67 points below average.",
        [8.9, 20.0],
    )
    assert problems
    assert "1.67" in problems[0]


def test_template_explanation_states_the_right_side_of_the_average():
    above = template_explanation(12.6, 2.0, 11.9, [], 4, 30)
    below = template_explanation(8.9, 2.0, 11.9, [], 5, 30)
    assert "above the cohort average" in above
    assert "below the cohort average" in below


def test_template_explanation_never_claims_a_pass_or_fail():
    text = template_explanation(9.8, 2.0, 11.9, [], 6, 30).lower()
    assert "will fail" not in text
    assert "will pass" not in text


# --- the end to end path, with the model stubbed --------------------------

def test_empty_input_asks_for_a_description_without_calling_the_model():
    from src import app

    answer, details = app.respond("   ")
    assert "could not find anything about a student" in answer.lower()
    assert details == ""


def test_an_out_of_scope_question_is_refused(monkeypatch):
    """The LLM correctly returns {} for "what is the capital of France".
    The interface must turn that into a refusal, not a prediction built
    entirely from typical values."""
    from src import app

    monkeypatch.setattr(app, "parse_features", lambda text: validate({}))
    answer, _ = app.respond("What is the capital of France?")
    assert "only estimates final grades" in answer


def test_a_parse_with_only_rejected_values_explains_what_failed(monkeypatch):
    from src import app

    monkeypatch.setattr(
        app, "parse_features", lambda text: validate({"Mjob": "astronaut"})
    )
    answer, details = app.respond("my mum is an astronaut")
    assert "could not find anything about a student" in answer.lower()
    assert "Mjob" in details


# --- the insufficient input path ------------------------------------------

def test_one_stated_feature_asks_a_question_instead_of_predicting(monkeypatch):
    """The reviewer's case. One valid feature must produce a request for more,
    not a prediction built from twenty nine imputed values."""
    from src import app

    monkeypatch.setattr(app, "parse_features", lambda text: validate({"age": 17}))
    monkeypatch.setattr(
        app, "ask_clarifying",
        lambda stated, wanted, reason, fallback: fallback,
    )

    answer, details = app.respond("The student is 17.")
    assert "out of 20" not in answer
    assert "Not enough to estimate yet" in details


def test_a_sufficient_description_still_predicts(monkeypatch):
    """Stubs the trained model too, so the suite needs no MLflow database."""
    from src import app

    class StubPredictor:
        def predict(self, parse):
            return {
                "prediction": 8.9, "uncertainty": 1.97,
                "interval_radius": 3.64, "interval_coverage": 0.9,
                "interval_coverage_measured": 0.9, "interval_bucket": 3,
                "low": 5.3, "high": 12.5, "drivers": [], "rejected": {},
                "stated": parse.provided, "imputed": parse.missing,
                "n_stated": len(parse.provided), "n_features": 30,
                "model_name": "stub", "pass_mark": 10, "cohort_mean": 11.91,
            }

    monkeypatch.setattr(
        app, "parse_features",
        lambda text: validate({"age": 17, "failures": 2, "absences": 12}),
    )
    monkeypatch.setattr(app, "predictor", lambda: StubPredictor())
    monkeypatch.setattr(
        app, "explain_prediction",
        lambda *args, **kwargs: "stub explanation",
    )

    answer, details = app.respond("stub")
    assert answer == "stub explanation"
    assert "Predicted final grade" in details


def test_the_interval_is_labelled_as_a_conformal_prediction_interval(monkeypatch):
    """Guards against the wording the reviewer objected to coming back."""
    from src import app

    result = {
        "prediction": 8.9, "uncertainty": 1.97,
        "interval_radius": 3.64, "interval_coverage": 0.9,
        "interval_coverage_measured": 0.9, "interval_bucket": 3,
        "low": 5.3, "high": 12.5, "drivers": [], "rejected": {},
        "stated": ["age"], "imputed": [], "n_stated": 1, "n_features": 30,
        "model_name": "baseline_random_forest", "pass_mark": 10,
        "cohort_mean": 11.91,
    }
    text = app.format_details(result)
    assert "prediction interval" in text
    assert "Typical range" not in text
    assert "conformal" in text
