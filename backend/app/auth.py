from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

AUTH_DB_PATH = Path(os.getenv("AUTH_DB_PATH", str(Path(__file__).resolve().parent.parent / "satquery_auth.db")))
AUTH_SECRET = os.getenv("AUTH_SECRET") or "satquery-local-dev-secret-change-in-prod"
TOKEN_TTL_SECONDS = int(os.getenv("AUTH_TOKEN_TTL_SECONDS", "86400"))
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
bearer_scheme = HTTPBearer(auto_error=False)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode(encoded + padding)


def hash_password(password: str, salt_hex: str | None = None) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return f"pbkdf2_sha256${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_hex, expected_hex = stored_hash.split("$", 2)
    except ValueError:
        return False
    if scheme != "pbkdf2_sha256" or not expected_hex:
        return False
    candidate = hash_password(password, salt_hex)
    return hmac.compare_digest(candidate, stored_hash)


def create_access_token(user: dict[str, Any]) -> str:
    now = int(time.time())
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": str(user["id"]),
                "email": user["email"],
                "name": user["name"],
                "role": user["role"],
                "avatar_url": user.get("avatar_url"),
                "auth_provider": user.get("auth_provider", "local"),
                "iat": now,
                "exp": now + TOKEN_TTL_SECONDS,
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    signature = hmac.new(AUTH_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(signature)}"


def decode_access_token(token: str) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Invalid token format")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(AUTH_SECRET.encode("utf-8"), signing_input, hashlib.sha256).digest()
    provided_sig = _b64url_decode(sig_b64)
    if not hmac.compare_digest(expected_sig, provided_sig):
        raise ValueError("Invalid token signature")
    payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    if int(payload.get("exp", 0)) < int(time.time()):
        raise ValueError("Token expired")
    return payload


def _connect() -> sqlite3.Connection:
    AUTH_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(AUTH_DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_auth_db() -> None:
    with closing(_connect()) as conn:
        with conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL DEFAULT '',
                    auth_provider TEXT NOT NULL DEFAULT 'local',
                    google_sub TEXT,
                    avatar_url TEXT,
                    role TEXT NOT NULL DEFAULT 'Geospatial Analyst',
                    created_at TEXT NOT NULL
                )
                """
            )
            columns = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
            if "auth_provider" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN auth_provider TEXT NOT NULL DEFAULT 'local'")
            if "google_sub" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN google_sub TEXT")
            if "avatar_url" not in columns:
                conn.execute("ALTER TABLE users ADD COLUMN avatar_url TEXT")


def _public_user(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "avatar_url": row["avatar_url"],
        "auth_provider": row["auth_provider"],
    }


def normalize_email(email: str) -> str:
    clean = email.strip().lower()
    if not EMAIL_PATTERN.match(clean):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid email address")
    return clean


def register_user(name: str, email: str, password: str) -> dict[str, Any]:
    init_auth_db()
    clean_name = name.strip()
    if len(clean_name) < 2:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Name must be at least 2 characters")
    clean_email = normalize_email(email)
    with closing(_connect()) as conn:
        with conn:
            existing = conn.execute("SELECT id FROM users WHERE email = ?", (clean_email,)).fetchone()
            if existing is not None:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="An account with this email already exists")
            cursor = conn.execute(
                """
                INSERT INTO users (name, email, password_hash, auth_provider, role, created_at)
                VALUES (?, ?, ?, 'local', 'Geospatial Analyst', ?)
                """,
                (
                    clean_name,
                    clean_email,
                    hash_password(password),
                    datetime.now(timezone.utc).isoformat(),
                ),
            )
            row = conn.execute(
                "SELECT id, name, email, role, avatar_url, auth_provider FROM users WHERE id = ?",
                (cursor.lastrowid,),
            ).fetchone()
    user = _public_user(row)
    return {"access_token": create_access_token(user), "token_type": "bearer", "user": user}


def authenticate_user(email: str, password: str) -> dict[str, Any]:
    init_auth_db()
    clean_email = normalize_email(email)
    with closing(_connect()) as conn:
        row = conn.execute(
            "SELECT id, name, email, password_hash, role, avatar_url, auth_provider FROM users WHERE email = ?",
            (clean_email,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")
    if not row["password_hash"] and row["auth_provider"] == "google":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This account uses Google Sign-In. Please click Continue with Google.",
        )
    if not verify_password(password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")
    user = _public_user(row)
    return {"access_token": create_access_token(user), "token_type": "bearer", "user": user}


def authenticate_google(credential: str) -> dict[str, Any]:
    google_client_id = os.getenv("GOOGLE_CLIENT_ID", GOOGLE_CLIENT_ID).strip()
    if not google_client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google SSO is not configured on the backend (missing GOOGLE_CLIENT_ID).",
        )
    try:
        idinfo = google_id_token.verify_oauth2_token(
            credential,
            google_requests.Request(),
            google_client_id,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Google credential.",
        ) from exc

    if not idinfo.get("email_verified"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email is not verified.",
        )

    clean_email = normalize_email(str(idinfo.get("email", "")))
    display_name = str(idinfo.get("name") or clean_email.split("@")[0]).strip()
    google_sub = str(idinfo.get("sub") or "")
    avatar_url = str(idinfo.get("picture") or "") or None

    init_auth_db()
    with closing(_connect()) as conn:
        with conn:
            existing = conn.execute(
                "SELECT id, name, email, password_hash, role, avatar_url, auth_provider FROM users WHERE email = ?",
                (clean_email,),
            ).fetchone()
            if existing is None:
                cursor = conn.execute(
                    """
                    INSERT INTO users (name, email, password_hash, auth_provider, google_sub, avatar_url, role, created_at)
                    VALUES (?, ?, '', 'google', ?, ?, 'Geospatial Analyst', ?)
                    """,
                    (
                        display_name,
                        clean_email,
                        google_sub,
                        avatar_url,
                        datetime.now(timezone.utc).isoformat(),
                    ),
                )
                user_id = cursor.lastrowid
            else:
                next_provider = "local,google" if existing["password_hash"] else "google"
                conn.execute(
                    """
                    UPDATE users
                    SET name = ?, google_sub = ?, avatar_url = ?, auth_provider = ?
                    WHERE id = ?
                    """,
                    (
                        display_name or existing["name"],
                        google_sub,
                        avatar_url,
                        next_provider,
                        existing["id"],
                    ),
                )
                user_id = existing["id"]
            row = conn.execute(
                "SELECT id, name, email, role, avatar_url, auth_provider FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()

    user = _public_user(row)
    return {"access_token": create_access_token(user), "token_type": "bearer", "user": user}


def get_auth_config() -> dict[str, Any]:
    client_id = os.getenv("GOOGLE_CLIENT_ID", GOOGLE_CLIENT_ID).strip()
    return {"google_enabled": bool(client_id), "google_client_id": client_id}


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(credentials.credentials)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    return {
        "id": int(payload["sub"]),
        "email": payload["email"],
        "name": payload["name"],
        "role": payload.get("role", "Geospatial Analyst"),
        "avatar_url": payload.get("avatar_url"),
        "auth_provider": payload.get("auth_provider", "local"),
    }
