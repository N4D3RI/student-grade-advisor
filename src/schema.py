"""The feature schema.

One source of truth for what the model expects, used by four things at once:
the prompt the LLM sees, the validator that coerces its output, the logic that
decides what is missing, and the tests. Keeping them in one place is what stops
the prompt and the validator drifting apart, which is the LLM equivalent of
training and serving skew.

Every ordinal encoding here comes from the UCI documentation shipped with the
dataset. The descriptions are written for a person, because they are what the
LLM reads.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class Feature:
    name: str
    kind: str                      # "numeric", "ordinal" or "categorical"
    description: str               # what the LLM reads
    low: float | None = None       # ordinal and numeric bounds, inclusive
    high: float | None = None
    choices: tuple[str, ...] = ()  # categorical values as stored in the data
    scale: str = ""                # what each ordinal level means
    # Upper edges of the raw quantity each ordinal level covers. studytime is
    # stored as a 1 to 4 code but a user says "about 5 hours a week", and a
    # small model will pass the 5 straight through. Rather than reject a value
    # the user genuinely stated, an out of range number is reinterpreted as the
    # raw quantity and binned. Only set where a raw quantity exists.
    raw_bins: tuple[float, ...] = ()
    raw_unit: str = ""


FEATURES: tuple[Feature, ...] = (
    Feature("age", "numeric", "student's age in years", 15, 22),
    Feature("sex", "categorical", "student's sex", choices=("F", "M")),
    Feature("school", "categorical", "which school", choices=("GP", "MS")),
    Feature("address", "categorical", "home address type, urban or rural",
            choices=("U", "R")),
    Feature("famsize", "categorical", "family size, 3 or fewer, or more than 3",
            choices=("LE3", "GT3")),
    Feature("Pstatus", "categorical", "parents living together or apart",
            choices=("T", "A")),
    Feature("Medu", "ordinal", "mother's education level", 0, 4,
            scale="0 none, 1 primary, 2 middle school, 3 secondary, 4 higher"),
    Feature("Fedu", "ordinal", "father's education level", 0, 4,
            scale="0 none, 1 primary, 2 middle school, 3 secondary, 4 higher"),
    Feature("Mjob", "categorical", "mother's job",
            choices=("teacher", "health", "services", "at_home", "other")),
    Feature("Fjob", "categorical", "father's job",
            choices=("teacher", "health", "services", "at_home", "other")),
    Feature("reason", "categorical", "why this school was chosen",
            choices=("home", "reputation", "course", "other")),
    Feature("guardian", "categorical", "student's guardian",
            choices=("mother", "father", "other")),
    Feature("traveltime", "ordinal", "travel time from home to school", 1, 4,
            scale="1 under 15 min, 2 is 15 to 30 min, 3 is 30 to 60 min, 4 over an hour",
            raw_bins=(15, 30, 60), raw_unit="minutes"),
    Feature("studytime", "ordinal", "weekly study time", 1, 4,
            scale="1 under 2 hours, 2 is 2 to 5, 3 is 5 to 10, 4 over 10 hours",
            raw_bins=(2, 5, 10), raw_unit="hours per week"),
    Feature("failures", "numeric", "number of past class failures", 0, 4),
    Feature("schoolsup", "categorical", "extra educational support from the school",
            choices=("yes", "no")),
    Feature("famsup", "categorical", "educational support from the family",
            choices=("yes", "no")),
    Feature("paid", "categorical", "extra paid classes in this subject",
            choices=("yes", "no")),
    Feature("activities", "categorical", "extracurricular activities",
            choices=("yes", "no")),
    Feature("nursery", "categorical", "attended nursery school",
            choices=("yes", "no")),
    Feature("higher", "categorical", "wants to go on to higher education",
            choices=("yes", "no")),
    Feature("internet", "categorical", "internet access at home",
            choices=("yes", "no")),
    Feature("romantic", "categorical", "in a romantic relationship",
            choices=("yes", "no")),
    Feature("famrel", "ordinal", "quality of family relationships", 1, 5,
            scale="1 very bad to 5 excellent"),
    Feature("freetime", "ordinal", "free time after school", 1, 5,
            scale="1 very low to 5 very high"),
    Feature("goout", "ordinal", "how often they go out with friends", 1, 5,
            scale="1 very low to 5 very high"),
    Feature("Dalc", "ordinal", "alcohol consumption on school days", 1, 5,
            scale="1 very low to 5 very high"),
    Feature("Walc", "ordinal", "alcohol consumption at weekends", 1, 5,
            scale="1 very low to 5 very high"),
    Feature("health", "ordinal", "current health status", 1, 5,
            scale="1 very bad to 5 very good"),
    Feature("absences", "numeric", "number of school absences", 0, 93),
)

FEATURES_BY_NAME: dict[str, Feature] = {f.name: f for f in FEATURES}
FEATURE_NAMES: tuple[str, ...] = tuple(f.name for f in FEATURES)

# Words people actually use, mapped to the codes the data stores. The LLM is
# asked for the code, but a small model will often return the English instead,
# and coercing it is cheaper and more reliable than prompting harder.
SYNONYMS: dict[str, dict[str, str]] = {
    "sex": {"female": "F", "girl": "F", "woman": "F", "f": "F",
            "male": "M", "boy": "M", "man": "M", "m": "M"},
    "address": {"urban": "U", "city": "U", "town": "U", "u": "U",
                "rural": "R", "country": "R", "countryside": "R", "r": "R"},
    "famsize": {"small": "LE3", "le3": "LE3", "gt3": "GT3", "large": "GT3",
                "big": "GT3"},
    "Pstatus": {"together": "T", "t": "T", "apart": "A", "separated": "A",
                "divorced": "A", "a": "A"},
}

# Count features where a plain "no" or "never" means zero. Only these two,
# because "no" means zero absences but says nothing about a travel time.
ZERO_WORD_FEATURES = {"failures", "absences"}
ZERO_WORDS = {"no", "none", "never", "zero", "nil", "n/a none"}

YES_WORDS = {"yes", "y", "true", "1", "yeah", "yep", "does", "has"}
NO_WORDS = {"no", "n", "false", "0", "none", "nope", "never", "does not", "doesn't"}


def schema_prompt_block() -> str:
    """The feature list, formatted for the extraction prompt."""
    lines = []
    for feature in FEATURES:
        if feature.kind == "categorical":
            allowed = " | ".join(feature.choices)
            lines.append(f"{feature.name}: {feature.description}. One of: {allowed}")
        elif feature.kind == "ordinal":
            lines.append(
                f"{feature.name}: {feature.description}. "
                f"Integer {int(feature.low)} to {int(feature.high)} "
                f"({feature.scale})"
            )
        else:
            lines.append(
                f"{feature.name}: {feature.description}. "
                f"Number {int(feature.low)} to {int(feature.high)}"
            )
    return "\n".join(lines)


def describe_value(name: str, value: Any) -> str:
    """Render a stored value the way a person would say it.

    studytime is stored as 1 to 4. Handing those codes to the language model
    gets them read as hours, because 1 and 2 look like quantities. The schema
    already knows what each level means, so it says so.
    """
    feature = FEATURES_BY_NAME.get(name)
    if feature is None:
        return str(value)

    if feature.kind == "ordinal" and feature.raw_bins:
        level = int(round(float(value)))
        edges = feature.raw_bins
        unit = feature.raw_unit
        if level <= 1:
            return f"under {edges[0]:g} {unit}"
        if level - 2 < len(edges) - 1:
            return f"{edges[level - 2]:g} to {edges[level - 1]:g} {unit}"
        return f"over {edges[-1]:g} {unit}"

    if feature.kind == "ordinal":
        return f"{int(round(float(value)))} on a {int(feature.low)} to " \
               f"{int(feature.high)} scale where {feature.scale}"

    if feature.kind == "numeric":
        number = float(value)
        return f"{number:g} {feature.description.split(' ')[-1]}" \
            if name == "absences" else f"{number:g}"

    return str(value)


@dataclass
class ParseResult:
    """What came out of a parse, and what did not."""

    features: dict[str, Any] = field(default_factory=dict)
    rejected: dict[str, str] = field(default_factory=dict)
    raw: str = ""

    @property
    def provided(self) -> list[str]:
        return sorted(self.features)

    @property
    def missing(self) -> list[str]:
        return [name for name in FEATURE_NAMES if name not in self.features]


def coerce_value(name: str, value: Any) -> tuple[Any | None, str | None]:
    """Turn one raw LLM value into a valid feature value, or reject it.

    Returns (value, None) on success and (None, reason) on failure. Nothing is
    guessed: a value that cannot be coerced is dropped and treated as missing,
    because an imputed median is honest and an invented category is not.
    """
    feature = FEATURES_BY_NAME.get(name)
    if feature is None:
        return None, "not a known feature"

    if value is None:
        return None, "null"

    text = str(value).strip()
    if text == "" or text.lower() in {"unknown", "n/a", "na", "null", "none stated"}:
        return None, "not stated"

    if feature.kind == "categorical":
        lowered = text.lower()

        if feature.choices == ("yes", "no"):
            if lowered in YES_WORDS:
                return "yes", None
            if lowered in NO_WORDS:
                return "no", None
            return None, f"'{text}' is not yes or no"

        for choice in feature.choices:
            if lowered == choice.lower():
                return choice, None

        mapped = SYNONYMS.get(name, {}).get(lowered)
        if mapped is not None:
            return mapped, None

        return None, f"'{text}' is not one of {', '.join(feature.choices)}"

    if name in ZERO_WORD_FEATURES and text.lower() in ZERO_WORDS:
        return 0.0, None

    try:
        number = float(text)
    except ValueError:
        return None, f"'{text}' is not a number"

    if feature.kind == "ordinal":
        number = round(number)

    if feature.kind == "ordinal" and feature.raw_bins and number > feature.high:
        # The user stated a raw quantity, not a code. Bin it.
        level = 1
        for edge in feature.raw_bins:
            if number > edge:
                level += 1
        return min(level, int(feature.high)), None

    if feature.low is not None and number < feature.low:
        return None, f"{number:g} is below the minimum of {feature.low:g}"
    if feature.high is not None and number > feature.high:
        return None, f"{number:g} is above the maximum of {feature.high:g}"

    return (int(number) if feature.kind == "ordinal" else number), None


def validate(candidate: dict[str, Any]) -> ParseResult:
    """Coerce every key of a raw extraction into the schema."""
    result = ParseResult()
    for name, value in candidate.items():
        coerced, reason = coerce_value(name, value)
        if reason is None:
            result.features[name] = coerced
        else:
            result.rejected[name] = reason
    return result
