"""Measure how accurately the LLM layer extracts features from plain English.

The reviewer's point was fair: the interface tests cover JSON parsing, schema
validation and error handling, all of which are deterministic, and none of
which test the part that can actually drift. This does.

    python -m src.eval_extraction

Runs every case in eval/extraction_cases.json through the real extraction path
and scores it per field, because per query accuracy hides the useful detail. A
query where four of five fields are right is not a failure, and knowing *which*
field was wrong is what tells you whether to fix the prompt, the schema or the
model.

Three numbers come out:

- **precision**: of the values it produced, how many were correct
- **recall**: of the values a human would extract, how many it found
- **hallucination rate**: values produced for fields the text never mentions

Precision matters most here. A missed field is imputed and the interface says
so. An invented field is a wrong number presented as something the user said.

Writes reports/extraction_eval.json.
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path

from src.llm import parse_features

CASES_PATH = Path("eval/extraction_cases.json")
REPORTS_DIR = Path("reports")


def values_match(expected, actual) -> bool:
    """Compare a expected value to an extracted one, tolerantly on type."""
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        return abs(float(expected) - float(actual)) < 1e-6
    return str(expected).strip().lower() == str(actual).strip().lower()


def main() -> int:
    parser = argparse.ArgumentParser(description="Score feature extraction.")
    parser.add_argument("--cases", default=str(CASES_PATH))
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()

    cases = json.loads(Path(args.cases).read_text())["cases"]
    if args.limit:
        cases = cases[: args.limit]

    correct = missing = wrong = hallucinated = 0
    per_case = []
    wrong_fields: Counter = Counter()
    hallucinated_fields: Counter = Counter()

    for index, case in enumerate(cases, start=1):
        result = parse_features(case["text"])
        expected = case["expected"]
        actual = result.features

        case_correct = []
        case_wrong = []
        case_missing = []
        case_extra = []

        for field, value in expected.items():
            if field not in actual:
                missing += 1
                case_missing.append(field)
            elif values_match(value, actual[field]):
                correct += 1
                case_correct.append(field)
            else:
                wrong += 1
                wrong_fields[field] += 1
                case_wrong.append(f"{field}={actual[field]} (wanted {value})")

        for field in actual:
            if field not in expected:
                hallucinated += 1
                hallucinated_fields[field] += 1
                case_extra.append(f"{field}={actual[field]}")

        per_case.append(
            {
                "text": case["text"],
                "expected": expected,
                "extracted": actual,
                "correct": case_correct,
                "wrong": case_wrong,
                "missing": case_missing,
                "extra": case_extra,
                "rejected": result.rejected,
            }
        )

        flag = "ok " if not (case_wrong or case_extra or case_missing) else "   "
        print(f"{flag}{index:>3}. {len(case_correct)}/{len(expected)} "
              f"correct  {case['text'][:56]}")
        for note in case_wrong + [f"extra {e}" for e in case_extra]:
            print(f"        {note}")

    produced = correct + wrong + hallucinated
    expected_total = correct + wrong + missing

    precision = correct / produced if produced else 0.0
    recall = correct / expected_total if expected_total else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if precision + recall else 0.0
    hallucination_rate = hallucinated / produced if produced else 0.0

    exact = sum(
        1 for c in per_case
        if not c["wrong"] and not c["missing"] and not c["extra"]
    )

    print()
    print("=" * 72)
    print(f"EXTRACTION ACCURACY over {len(cases)} queries, "
          f"{expected_total} expected field values")
    print("=" * 72)
    print(f"correct          {correct}")
    print(f"wrong value      {wrong}")
    print(f"missed           {missing}")
    print(f"invented         {hallucinated}")
    print("-" * 72)
    print(f"precision        {precision:.1%}   of what it produced, how much was right")
    print(f"recall           {recall:.1%}   of what was there, how much it found")
    print(f"F1               {f1:.1%}")
    print(f"hallucination    {hallucination_rate:.1%}")
    print(f"exact queries    {exact}/{len(cases)} with nothing wrong, missed or invented")

    if wrong_fields:
        print("-" * 72)
        print("most often wrong: " + ", ".join(
            f"{name} ({count})" for name, count in wrong_fields.most_common(5)))
    if hallucinated_fields:
        print("most often invented: " + ", ".join(
            f"{name} ({count})" for name, count in hallucinated_fields.most_common(5)))

    REPORTS_DIR.mkdir(exist_ok=True)
    (REPORTS_DIR / "extraction_eval.json").write_text(
        json.dumps(
            {
                "queries": len(cases),
                "expected_values": expected_total,
                "correct": correct,
                "wrong": wrong,
                "missed": missing,
                "invented": hallucinated,
                "precision": round(precision, 4),
                "recall": round(recall, 4),
                "f1": round(f1, 4),
                "hallucination_rate": round(hallucination_rate, 4),
                "exact_queries": exact,
                "per_case": per_case,
            },
            indent=2,
        )
    )
    print(f"\nwrote {REPORTS_DIR}/extraction_eval.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
