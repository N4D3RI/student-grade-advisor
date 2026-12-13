# Runs the Gradio application with no credentials and no external services.
# The LLM is a local Hugging Face model, so the only network access needed is
# the one off model download on first start.
FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    GRADIO_SERVER_NAME=0.0.0.0 \
    HF_HOME=/home/app/.cache/huggingface

WORKDIR /app

# git is needed because DVC refuses to operate outside a repository, and the
# dataset is pulled from the in repo DVC remote at build time.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

# Dependencies first, so a source change does not invalidate the pip layer.
# The CPU wheel index keeps torch from pulling several GB of CUDA libraries
# that are useless in this image.
COPY requirements.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu \
    -r requirements.txt

COPY . .

# Materialize the dataset from the committed DVC remote, then train the model
# the application loads. Doing it at build time means the container starts
# ready to answer rather than training on first request.
RUN dvc pull \
    && python -m src.train --config configs/config.yaml \
    && python -m src.compare_experiments

EXPOSE 7860

CMD ["python", "-m", "src.app"]
