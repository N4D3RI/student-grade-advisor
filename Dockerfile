# Runs the Gradio application with no credentials and no external services.
# The LLM is a local Hugging Face model, so the only network access needed is
# the one off model download on first start.
FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    GRADIO_SERVER_NAME=0.0.0.0 \
    HF_HOME=/home/app/.cache/huggingface

WORKDIR /app

# Dependencies first, so a source change does not invalidate the pip layer.
# The CPU wheel index keeps torch from pulling several GB of CUDA libraries
# that are useless in this image.
COPY requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu \
    -r requirements.txt

COPY . .

# Build the dataset from its public source rather than pulling it with DVC.
#
# An earlier version ran "dvc pull" here and would have failed: .dockerignore
# excludes .git, DVC refuses to operate outside a Git repository, and
# installing git does not create one. The DVC remote also lives outside the
# repository now, so it is not present in the build context at all.
#
# scripts/prepare_dataset.py downloads from the UCI archive and regenerates the
# file byte for byte, verified against the md5 in data/raw/students.csv.dvc, so
# the image trains on exactly the tracked data version.
#
# The conformal radii are produced by the training step itself and copied to
# reports/ by the comparison step, so there is no separate calibration command.
RUN python scripts/prepare_dataset.py \
    && python -m src.train --config configs/config.yaml \
    && python -m src.compare_experiments \
    && python -m src.importance --config configs/config.yaml --repeats 5

EXPOSE 7860

CMD ["python", "-m", "src.app"]
