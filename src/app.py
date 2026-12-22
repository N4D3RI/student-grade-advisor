"""The Gradio application.

    python -m src.app

A counsellor describes a student in plain English. The LLM extracts whatever
the text supports, the schema validator coerces or rejects each value, the
trained model predicts a final grade, the pipeline computes which stated values
moved that prediction, and the LLM phrases the result.

The one rule the interface enforces above everything: it reports a predicted
grade and its drivers, and never a pass or fail verdict. Across ten random
splits the model beats predicting the mean on grade point error 10 times out of
10, and on the pass or fail call only 4 times out of 10. Shipping a verdict
would dress a majority class guess up as a prediction.
"""
from __future__ import annotations

import gradio as gr

from src.llm import ask_clarifying, explain_prediction, parse_features
from src.predict import GradePredictor
from src.schema import FEATURE_NAMES, FEATURES_BY_NAME
from src.sufficiency import check as check_sufficiency
from src.sufficiency import clarifying_message

EXAMPLES = [
    "She is 17, has failed two classes before, studies less than two hours a "
    "week, missed about 12 days last year and does not want to go on to "
    "higher education.",
    "16 year old boy from a rural area, mother is a teacher, studies around "
    "six hours a week, never misses school and wants to go to university.",
    "He is 18 and in a relationship. I do not know anything about his family.",
    "The student is 17.",
    "What is the capital of France?",
]

NOT_ENOUGH = (
    "I could not find anything about a student in that. Describe one in plain "
    "English, for example their age, how much they study, how many classes "
    "they have failed before, or how often they miss school.\n\n"
    "This tool only estimates final grades for secondary school students from "
    "background and behaviour. It cannot answer anything else."
)

_predictor: GradePredictor | None = None


def predictor() -> GradePredictor:
    """Load the model once, on first use rather than at import."""
    global _predictor
    if _predictor is None:
        _predictor = GradePredictor()
    return _predictor


def format_details(result: dict) -> str:
    lines = [
        f"**Predicted final grade** {result['prediction']:.1f} out of 20",
        f"Mean absolute error of this model: {result['uncertainty']:.1f} grade "
        f"points. That is an average error, not an interval.",
        "",
        f"Stated {result['n_stated']} of {result['n_features']} features. "
        f"The remaining {len(result['imputed'])} were filled with the value a "
        f"typical student in the data has.",
    ]

    if result["interval_radius"] is not None:
        lines.insert(
            1,
            f"**{result['interval_coverage']:.0%} prediction interval** "
            f"{result['low']:.1f} to {result['high']:.1f}, from split conformal "
            f"prediction calibrated on this same fitted model at "
            f"{result['interval_bucket']} stated features"
            + (
                f". Measured coverage "
                f"{result['interval_coverage_measured']:.1%} on held out students."
                if result["interval_coverage_measured"] is not None else "."
            ),
        )

    if result["drivers"]:
        lines += ["", "**What moved the estimate**", "",
                  "| feature | stated | typical | effect on the estimate |",
                  "| --- | --- | --- | --- |"]
        for driver in result["drivers"]:
            lines.append(
                f"| {driver['feature']} | {driver['value']} | "
                f"{driver['typical']} | {driver['shift']:+.2f} grade points |"
            )

    if result["rejected"]:
        lines += ["", "**Could not use**", ""]
        for name, reason in result["rejected"].items():
            lines.append(f"- `{name}`: {reason}, so a typical value was used instead")

    lines += [
        "",
        "---",
        "",
        f"Model: `{result['model_name']}`. Trained on background and behaviour "
        "only, with no coursework marks, so it can be used at the start of "
        "term. It estimates a grade; it does not decide whether a student "
        "passes.",
    ]
    return "\n".join(lines)


def format_rejected(parse) -> str:
    if not parse.rejected:
        return ""
    rows = "\n".join(
        f"- `{name}`: {reason}" for name, reason in parse.rejected.items()
    )
    return f"\n\n**Values I could not use**\n\n{rows}"


def respond(message: str) -> tuple[str, str]:
    if not message or not message.strip():
        return NOT_ENOUGH, ""

    parse = parse_features(message)

    # Nothing usable came out. Two different causes, one honest reply: either
    # the text was not about a student, or it was too vague to pin a value on.
    if not parse.features:
        return NOT_ENOUGH, format_rejected(parse)

    # Enough to be worth a prediction? Predicting from one or two stated values
    # means filling twenty eight with typical ones and presenting the result as
    # though it were about this student. Ask instead.
    sufficiency = check_sufficiency(parse.provided)
    if not sufficiency.sufficient:
        fallback = clarifying_message(sufficiency, parse.provided)
        question = ask_clarifying(
            [FEATURES_BY_NAME[n].description for n in parse.provided
             if n in FEATURES_BY_NAME],
            sufficiency.questions,
            sufficiency.reason,
            fallback,
        )
        detail = (
            f"**Not enough to estimate yet**\n\n"
            f"Stated {sufficiency.n_stated} feature"
            f"{'' if sufficiency.n_stated == 1 else 's'}. "
            f"{fallback}"
            f"{format_rejected(parse)}"
        )
        return question, detail

    result = predictor().predict(parse)
    explanation = explain_prediction(
        result["prediction"], parse, result["drivers"],
        result["uncertainty"], result["cohort_mean"],
        interval=(
            (result["low"], result["high"], result["interval_coverage"])
            if result["interval_radius"] is not None else None
        ),
    )
    return explanation, format_details(result)


def build_interface() -> gr.Blocks:
    with gr.Blocks(title="Student grade estimate") as demo:
        gr.Markdown(
            "# Early term grade estimate\n\n"
            "Describe a student in plain English. This estimates their final "
            "grade on the 0 to 20 scale from background and behaviour only, "
            "with no coursework marks, so it can be run in the first week of "
            "term.\n\n"
            "It reports an estimate, a calibrated prediction interval and "
            "what drove it. It does not tell you whether a student will pass, "
            "because on that question the model is no better than assuming "
            "everyone does.\n\n"
            "If you give it too little to go on it asks for more rather than "
            "filling the gaps with typical values and calling the result a "
            "prediction about your student."
        )

        with gr.Row():
            with gr.Column(scale=3):
                message = gr.Textbox(
                    label="Describe the student",
                    placeholder="She is 17, has failed two classes, studies "
                                "about an hour a week and misses a lot of school.",
                    lines=4,
                )
                submit = gr.Button("Estimate", variant="primary")
                gr.Examples(examples=EXAMPLES, inputs=message)

            with gr.Column(scale=4):
                answer = gr.Markdown(label="Assessment")
                details = gr.Markdown(label="Details")

        submit.click(respond, inputs=message, outputs=[answer, details])
        message.submit(respond, inputs=message, outputs=[answer, details])

    return demo


def main() -> None:
    build_interface().launch(server_name="0.0.0.0", server_port=7860)


if __name__ == "__main__":
    main()
