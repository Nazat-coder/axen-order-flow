FROM node:22-alpine AS frontend-build

WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim

WORKDIR /app
COPY backend/pyproject.toml backend/pyproject.toml
COPY backend/app backend/app
COPY database database
COPY --from=frontend-build /frontend/dist /app/frontend-dist

RUN python -m pip install --upgrade pip && pip install --no-cache-dir -e ./backend
RUN groupadd --system axen && useradd --system --gid axen --home-dir /app axen \
    && chown -R axen:axen /app

USER axen

EXPOSE 10000
CMD ["sh", "-c", "alembic -c database/alembic.ini upgrade head && uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-10000}"]
