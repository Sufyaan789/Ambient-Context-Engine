# syntax=docker/dockerfile:1
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    CHROMA_DB_PATH=/data/chroma \
    BACKEND_HOST=0.0.0.0 \
    BACKEND_PORT=8000

WORKDIR /app

# Create non-root user and persistent data directory
RUN groupadd --system ace \
    && useradd --system --gid ace --create-home ace \
    && mkdir -p /data/chroma \
    && chown -R ace:ace /app /data/chroma

COPY requirements.txt /app/requirements.txt
RUN pip install --upgrade pip \
    && pip install -r /app/requirements.txt

COPY app /app/app

USER ace

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request, sys; r = urllib.request.urlopen('[http://127.0.0.1:8000/health](http://127.0.0.1:8000/health)', timeout=4); sys.exit(0 if r.status == 200 else 1)"

# IMPORTANT: Local ChromaDB PersistentClient uses SQLite under /data/chroma.
# Always run with --workers 1 against a single local SQLite file to prevent lock contention
# and index corruption. For multi-worker scaling, migrate to Chroma Server or Qdrant.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]