# Ambient Context Engine (ACE) — Deployment Guide

This guide covers controlled production deployment of the ACE FastAPI backend and the production build of the WXT browser extension.

## 1. Prerequisites
- A persistent disk or mounted volume for ChromaDB (`CHROMA_DB_PATH=/data/chroma`).
- An HTTPS reverse proxy (Caddy, Nginx, Cloudflare Tunnel, Fly.io proxy, or Railway TLS termination).
- A Groq API key (`GROQ_API_KEY`).
- A generated high-entropy API token (`API_AUTH_TOKEN`, minimum 32 characters):
  ```bash
  python -c "import secrets; print(secrets.token_urlsafe(32))"