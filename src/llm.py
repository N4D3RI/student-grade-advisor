"""The LLM layer: parse a sentence into features, then explain a prediction.

Runs a local Hugging Face instruct model. No API key, no network at inference
time, and a grader can clone the repository and run it without credentials of
their own.

The design rule that matters: **the LLM never produces a number that reaches
the user.** It extracts candidate values, which a schema validator then coerces
or rejects, and it phrases an explanation whose figures were all computed by
the pipeline. A small model will cheerfully invent a plausible grade if you let
it generate one, so it is never asked to.
"""
from __future__ import annotations

import json
import os
import re
from functools import lru_cache

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

from src.schema import ParseResult, schema_prompt_block, validate

# Overridable from the environment, so swapping the model is a config change
# rather than a code change. See .env.example.
DEFAULT_MODEL = os.environ.get("LLM_MODEL_NAME", "Qwen/Qwen2.5-1.5B-Instruct")

# Drivers smaller than this are not worth putting in front of the language
# model. In grade points on a 0 to 20 scale, a tenth of a point is noise.
MATERIAL_SHIFT = 0.10

EXTRACTION_SYSTEM = """You extract structured data about a student from text.

Return a single JSON object and nothing else. No explanation, no markdown
fence. Include a key ONLY if the text states or clearly implies it. Never guess
a value that is not supported by the text. An empty object is a correct answer
when the text states nothing.

Use these exact field names and encodings:

{schema}

Return numbers as numbers, not strings. For yes or no fields return "yes" or
"no". For coded fields return the code, not the English word."""

EXTRACTION_EXAMPLES = [
    (
        "She is 17, has never failed a class, studies around 6 hours a week "
        "and wants to go to university.",
        '{"age": 17, "failures": 0, "studytime": 3, "higher": "yes"}',
    ),
    (
        "16 year old boy, lives in a rural area, misses a lot of school, "
        "about 20 days last year, and goes out with friends constantly.",
        '{"age": 16, "sex": "M", "address": "R", "absences": 20, "goout": 5}',
    ),
    ("What is the weather like today?", "{}"),
]

EXPLANATION_SYSTEM = """You are a school counselling assistant. You write a
short, plain explanation of a grade prediction for a teacher or counsellor.

Rules you must follow:
- Use ONLY the facts given to you. Never invent a figure.
- Every claim about a feature must restate one of the given lines. Do NOT say a
  value is higher or lower than typical unless the line says so in words.
- Do not add numbers together yourself. If you need a total, use the combined
  effect figure given to you.
- Never state that the student will pass or fail. The model is not reliable for
  that call. Describe the predicted grade and its interval instead.
- The interval you are given is a 90 percent prediction interval. Describe it
  as that, with its two endpoints.
- The mean absolute error is an AVERAGE ERROR, not a range and not an
  interval. Never write "plus or minus" next to it.
- Be direct and brief, three or four sentences.
- Mention that the estimate is based on background and behaviour only, not on
  any coursework the student has done.
- No bullet points, no headings."""


@lru_cache(maxsize=2)
def load_llm(model_name: str = DEFAULT_MODEL):
    """Load the instruct model once and keep it. Cached across calls."""
    tokenizer = AutoTokenizer.from_pretrained(model_name)
    model = AutoModelForCausalLM.from_pretrained(
        model_name, dtype=torch.bfloat16, low_cpu_mem_usage=True
    )
    model.eval()
    return tokenizer, model


def generate(messages: list[dict], model_name: str = DEFAULT_MODEL,
             max_new_tokens: int = 320) -> str:
    tokenizer, model = load_llm(model_name)
    inputs = tokenizer.apply_chat_template(
        messages, add_generation_prompt=True, return_tensors="pt",
        return_dict=True,
    )
    with torch.no_grad():
        output = model.generate(
            **inputs,
            max_new_tokens=max_new_tokens,
            do_sample=False,
            pad_token_id=tokenizer.eos_token_id,
        )
    return tokenizer.decode(
        output[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True
    ).strip()


def extract_json(text: str) -> dict:
    """Pull the first JSON object out of a model response.

    Small models wrap JSON in prose or a markdown fence even when told not to,
    so this is a parser rather than a json.loads call. A response with no
    object at all returns {} rather than raising, because "the model said
    nothing usable" and "the user stated nothing" should reach the caller the
    same way.
    """
    fenced = re.search(r"```(?:json)?\s*(.*?)```", text, re.DOTALL)
    if fenced:
        text = fenced.group(1)

    start = text.find("{")
    if start == -1:
        return {}

    depth = 0
    for index in range(start, len(text)):
        if text[index] == "{":
            depth += 1
        elif text[index] == "}":
            depth -= 1
            if depth == 0:
                try:
                    parsed = json.loads(text[start:index + 1])
                except json.JSONDecodeError:
                    return {}
                return parsed if isinstance(parsed, dict) else {}
    return {}


def build_extraction_messages(user_text: str) -> list[dict]:
    messages = [
        {
            "role": "system",
            "content": EXTRACTION_SYSTEM.format(schema=schema_prompt_block()),
        }
    ]
    for example_in, example_out in EXTRACTION_EXAMPLES:
        messages.append({"role": "user", "content": example_in})
        messages.append({"role": "assistant", "content": example_out})
    messages.append({"role": "user", "content": user_text})
    return messages


def parse_features(user_text: str, model_name: str = DEFAULT_MODEL) -> ParseResult:
    """Turn a sentence into validated features.

    Three stages, and the separation is the point. The LLM proposes, the JSON
    parser salvages, and the schema validator decides. Anything the validator
    cannot coerce is recorded in `rejected` with a reason and treated as
    missing, never guessed.
    """
    raw = generate(build_extraction_messages(user_text), model_name,
                   max_new_tokens=256)
    result = validate(extract_json(raw))
    result.raw = raw
    return result


CLARIFY_SYSTEM = """You are a school counselling assistant. The user has not
given you enough information about a student to estimate a grade, and your job
is to ask for what is missing.

Rules you must follow:
- Ask only for the specific items listed in the facts you are given. Do not
  invent other questions.
- Never give an estimate, a number, or a guess. You do not have one.
- Two or three sentences, warm and direct, no bullet points and no headings."""


NUMBER_PATTERN = re.compile(r"-?\d+(?:\.\d+)?")


def verify_explanation(text: str, allowed: list[float], tolerance: float = 0.06):
    """Check that every number in the prose came from the facts.

    A small instruct model will state a figure it computed itself, or call a
    grade "below average" when it is above. Numbers are checkable, so they get
    checked. Anything not within tolerance of a supplied figure is a problem,
    and a response with problems is discarded rather than shown.

    This is the same shape as the refusal gate in the Sprint 16 RAG project: it
    is cheaper to withhold a fluent answer than to correct a wrong one after a
    user has read it.
    """
    problems = []
    for token in NUMBER_PATTERN.findall(text):
        value = float(token)
        if not any(abs(value - candidate) <= tolerance for candidate in allowed):
            problems.append(f"{value:g} is not a figure it was given")
    return problems


def template_explanation(
    prediction: float, uncertainty: float, cohort_mean: float,
    material: list[dict], n_stated: int, n_features: int,
    interval: tuple[float, float, float] | None = None,
) -> str:
    """The deterministic fallback, used when the model's prose fails checking.

    Plainer than the generated version and correct by construction, because
    every clause is assembled from a figure rather than written about one.
    """
    standing = (
        "above" if prediction > cohort_mean + 0.1
        else "below" if prediction < cohort_mean - 0.1
        else "about level with"
    )
    sentences = [
        f"The model estimates a final grade of {prediction:.1f} out of 20, "
        f"{standing} the cohort average of {cohort_mean:.1f}.",
        (
            f"The {interval[2]:.0%} prediction interval runs from "
            f"{interval[0]:.1f} to {interval[1]:.1f}, so treat this as a range "
            f"rather than a figure."
            if interval is not None else
            f"The model's mean absolute error is {uncertainty:.1f} grade "
            f"points, which is an average error rather than a range."
        ),
    ]
    if material:
        parts = [
            f"{d['feature']} is {d['comparison']} and "
            f"{d['direction']} by {abs(d['shift']):.2f}"
            for d in material
        ]
        sentences.append("Of what was stated, " + "; ".join(parts) + ".")
    sentences.append(
        f"{n_stated} of {n_features} features were stated and the rest were "
        f"filled with typical values. The estimate uses background and "
        f"behaviour only, with no coursework marks."
    )
    return " ".join(sentences)


def ask_clarifying(
    stated_descriptions: list[str],
    wanted_descriptions: list[str],
    reason: str,
    fallback: str,
    model_name: str = DEFAULT_MODEL,
) -> str:
    """Phrase a request for the missing information.

    Same discipline as the explanation path: the pipeline decides *what* to ask
    for, measured by permutation importance, and the language model only
    phrases it. If the model produces any number at all it is discarded, since
    there is no figure it could legitimately be quoting here.
    """
    have = "; ".join(stated_descriptions) if stated_descriptions else "nothing usable"
    want = "; ".join(wanted_descriptions)

    facts = (
        f"What the user has told you so far: {have}\n"
        f"Why that is not enough: {reason}\n"
        f"Ask the user for these, in this order: {want}"
    )

    written = generate(
        [
            {"role": "system", "content": CLARIFY_SYSTEM},
            {"role": "user", "content": facts},
        ],
        model_name,
        max_new_tokens=200,
    )

    if not written.strip() or verify_explanation(written, []):
        return fallback
    return written


def explain_prediction(
    prediction: float,
    parse: ParseResult,
    drivers: list[dict],
    uncertainty: float,
    cohort_mean: float,
    interval: tuple[float, float, float] | None = None,
    model_name: str = DEFAULT_MODEL,
) -> str:
    """Phrase a prediction the pipeline already computed.

    Every figure in the prompt is produced by the model or the data, never by
    the language model. It is a writer, not a calculator.
    """
    # Only the drivers that actually moved the number reach the prose. A tiny
    # shift is noise, and every extra line is another chance for a small model
    # to invert a yes into a no. The details table in the interface still shows
    # every driver with its exact figure, so nothing is hidden: the table is
    # authoritative and the prose is a summary of what mattered.
    material = [d for d in drivers if abs(d["shift"]) >= MATERIAL_SHIFT][:3]

    driver_lines = "\n".join(
        f"- {d['feature']} ({d['description']}): this student "
        f"{d['value_label']}, typical student {d['typical_label']}. "
        f"This is {d['comparison']} and it "
        f"{d['direction']} by {abs(d['shift']):.2f} grade points."
        for d in material
    ) or "- none stated, every feature was filled with a typical value"

    # Give the total rather than leaving it to be summed. A small model that
    # adds four numbers itself will quietly get it wrong, and a wrong total is
    # indistinguishable from a right one to the reader.
    combined = sum(d["shift"] for d in drivers)

    if interval is not None:
        low, high, coverage = interval
        interval_line = (
            f"{coverage:.0%} prediction interval: {low:.1f} to {high:.1f} "
            f"out of 20, calibrated by split conformal prediction\n"
        )
    else:
        low = high = coverage = None
        interval_line = ""

    facts = (
        f"Predicted final grade: {prediction:.1f} out of 20\n"
        f"{interval_line}"
        f"Average final grade across all students in the data: "
        f"{cohort_mean:.1f} out of 20\n"
        f"Combined effect of the stated features: "
        f"{combined:+.2f} grade points against a typical student\n"
        f"Mean absolute error of this model: {uncertainty:.1f} grade points. "
        f"This is an average error, not a range.\n"
        f"Features the user stated: {len(parse.provided)} of 30\n"
        f"Features filled with a typical value: {len(parse.missing)}\n"
        f"Notable differences from a typical student:\n{driver_lines}"
    )

    written = generate(
        [
            {"role": "system", "content": EXPLANATION_SYSTEM},
            {"role": "user", "content": facts},
        ],
        model_name,
        max_new_tokens=300,
    )

    allowed = [
        prediction, cohort_mean, uncertainty, combined, 20.0, 0.0,
        float(len(parse.provided)), float(len(parse.missing)), 30.0,
    ]
    if interval is not None:
        allowed += [low, high, coverage, coverage * 100]
    for driver in material:
        allowed += [driver["shift"], abs(driver["shift"])]
        for item in (driver["value"], driver["typical"]):
            try:
                allowed.append(float(item))
            except (TypeError, ValueError):
                pass

    if verify_explanation(written, allowed):
        return template_explanation(
            prediction, uncertainty, cohort_mean, material,
            len(parse.provided), 30, interval,
        )
    return written
