from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .analysis import make_chat_response, make_report, parse_query, run_analysis
from .auth import authenticate_google, authenticate_user, get_auth_config, get_current_user, init_auth_db, register_user
from .demo_data import DETECTIONS, SCHOOL, buffer_polygon, demo_payload, detection_features, layer_catalog
from .schemas import AnalyzeRequest, BufferRequest, ChatRequest, GoogleAuthRequest, LoginRequest, QueryRequest, RegisterRequest, ReportRequest

DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
]


def _get_allowed_origins() -> list[str]:
    raw = os.getenv("ALLOWED_ORIGINS", "")
    extra = [origin.strip().rstrip("/") for origin in raw.split(",") if origin.strip()]
    return list(dict.fromkeys([*DEFAULT_CORS_ORIGINS, *extra]))


_origin_regex = os.getenv("ALLOWED_ORIGIN_REGEX", r"^https://.*\.vercel\.app$").strip() or None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_auth_db()
    yield


app = FastAPI(title="SatQuery AI API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_get_allowed_origins(),
    allow_origin_regex=_origin_regex,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root() -> dict[str, str]:
    return {"status": "ok", "service": "satquery-api", "health": "/api/health"}


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "satquery-api"}


@app.get("/api/auth/config")
def auth_config() -> dict[str, Any]:
    return get_auth_config()


@app.post("/api/auth/register")
def auth_register(request: RegisterRequest) -> dict[str, Any]:
    return register_user(request.name, request.email, request.password)


@app.post("/api/auth/login")
def auth_login(request: LoginRequest) -> dict[str, Any]:
    return authenticate_user(request.email, request.password)


@app.post("/api/auth/google")
def auth_google(request: GoogleAuthRequest) -> dict[str, Any]:
    return authenticate_google(request.credential)


@app.get("/api/auth/me")
def auth_me(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": current_user}


@app.get("/api/demo")
def demo(_current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return demo_payload()


@app.post("/api/query")
def query(request: QueryRequest, _current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return {"parsed_query": parse_query(request.query).model_dump()}


@app.post("/api/analyze")
def analyze(request: AnalyzeRequest, _current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return run_analysis(request.query, request.radius_m)


@app.get("/api/layers")
def layers(_current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return {"layers": layer_catalog()}


@app.get("/api/detections")
def detections(_current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return {"detections": DETECTIONS, "geojson": detection_features()}


@app.post("/api/gis/buffer")
def gis_buffer(request: BufferRequest, _current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return {
        "center": request.center,
        "radius_m": request.radius_m,
        "geojson": {
            "type": "Feature",
            "properties": {"id": f"buffer-{request.radius_m}", "radius_m": request.radius_m},
            "geometry": buffer_polygon(request.center or SCHOOL["coordinates"], request.radius_m),
        },
    }


@app.post("/api/chat")
def chat(request: ChatRequest, _current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return make_chat_response(request.message, request.radius_m)


@app.post("/api/report")
def report(request: ReportRequest, _current_user: dict[str, Any] = Depends(get_current_user)) -> dict:
    return make_report(request.query, request.radius_m)
