"""Deciding whether the user has said enough to be worth a prediction.

The first version of this application would predict from a single stated
feature, silently filling the other twenty nine with typical values. A reviewer
caught it, and they were right: that is not a prediction about the student, it
is a prediction about the average student with one detail changed, presented as
though it were personal.

The policy here is deliberately simple and measured rather than invented:

1. At least MIN_STATED features must be stated at all.
2. At least one of them must be a feature that actually moves the model,
   defined as the top CORE_COUNT features by permutation importance.

Rule 2 is the one that matters. Three features that the model is insensitive to
are worth no more than zero features, and `reports/feature_importance.json`
says which those are. Eight of the thirty cost nothing at all when shuffled.

When the policy is not met the application asks for specific missing features,
chosen in importance order, instead of answering.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from src.schema import FEATURES_BY_NAME

IMPORTANCE_PATH = Path("reports/feature_importance.json")

# A prediction needs at least this many stated features.
MIN_STATED = 3

# How many of the top ranked features count as "informative" for rule 2.
CORE_COUNT = 8

# How many features to ask about at once. More than three reads as an
# interrogation and gets ignored.
ASK_COUNT = 3

# Used only if reports/feature_importance.json is missing. Measured ordering is
# always preferred; this exists so the application still behaves sensibly in a
# fresh clone where the importance script has not been run yet.
FALLBACK_RANKING = [
    "failures", "school", "schoolsup", "higher", "age",
    "Walc", "health", "reason", "studytime", "Fedu",
]


def load_ranking(path: Path = IMPORTANCE_PATH) -> list[str]:
    """Feature names in descending order of measured importance."""
    if not path.exists():
        return list(FALLBACK_RANKING)

    payload = json.loads(path.read_text())
    ranked = [item["feature"] for item in payload["ranked"]
              if item["importance"] > 0]
    return ranked or list(FALLBACK_RANKING)


@dataclass
class Sufficiency:
    sufficient: bool
    n_stated: int
    reason: str
    ask_for: list[str]

    @property
    def questions(self) -> list[str]:
        """Plain English descriptions of what to ask for."""
        out = []
        for name in self.ask_for:
            feature = FEATURES_BY_NAME.get(name)
            out.append(feature.description if feature else name)
        return out


def check(stated: list[str], ranking: list[str] | None = None) -> Sufficiency:
    """Decide whether `stated` is enough, and what to ask for if not."""
    ranking = load_ranking() if ranking is None else ranking
    core = set(ranking[:CORE_COUNT])

    missing_ranked = [name for name in ranking if name not in stated]
    ask_for = missing_ranked[:ASK_COUNT]

    if len(stated) < MIN_STATED:
        return Sufficiency(
            sufficient=False,
            n_stated=len(stated),
            reason=(
                f"only {len(stated)} of the {MIN_STATED} features needed for an "
                f"estimate were stated"
            ),
            ask_for=ask_for,
        )

    if not core.intersection(stated):
        return Sufficiency(
            sufficient=False,
            n_stated=len(stated),
            reason=(
                "none of what was stated is a feature this model is sensitive "
                "to, so an estimate would be about a typical student rather "
                "than this one"
            ),
            ask_for=[name for name in ranking[:CORE_COUNT]
                     if name not in stated][:ASK_COUNT],
        )

    return Sufficiency(True, len(stated), "", [])


def clarifying_message(result: Sufficiency, stated: list[str]) -> str:
    """The deterministic version of the question, used as the fallback."""
    lines = []
    if stated:
        readable = ", ".join(
            FEATURES_BY_NAME[name].description if name in FEATURES_BY_NAME else name
            for name in stated
        )
        lines.append(f"So far I have: {readable}.")
    else:
        lines.append("I did not get any usable details about the student.")

    lines.append(f"That is not enough for an estimate, because {result.reason}.")

    if result.questions:
        asks = "; ".join(result.questions)
        lines.append(
            f"The most useful things you could add, in order of how much they "
            f"move this model, are: {asks}."
        )

    return " ".join(lines)
