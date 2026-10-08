# backend/routers/collab.py — Collab endpoints
import os, json, time, pathlib, secrets
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, HTTPException, Request, WebSocket, Depends, Body, Query
from pydantic import BaseModel, Field

# Import our store and audit
from collab_store import get_collab_store
from audit import (
    get_audit_recorder, audit_event, audit_login, audit_logout,
    audit_workspace_open, audit_terminal_open, audit_command,
    audit_workspace_change, audit_message, AUDIT_DIR
)

router = APIRouter(prefix="/api/collab", tags=["collab"])

# Pydantic models
class UserCreate(BaseModel):
    username: str = Field(min_length=2, max_length=32, pattern=r'^[a-zA-Z0-9_-]+$')
    pin: str = Field(min_length=6, max_length=64)
    permission: str = Field(default="worker", pattern="^(viewer|worker)$")
    allowed_workspaces: List[str] = Field(default_factory=list)

class UserUpdate(BaseModel):
    permission: Optional[str] = Field(default=None, pattern="^(viewer|worker)$")
    allowed_workspaces: Optional[List[str]] = None

class PinChange(BaseModel):
    new_pin: str = Field(min_length=6, max_length=64)

class LoginRequest(BaseModel):
    username: str
    pin: str

class LoginResponse(BaseModel):
    token: str
    username: str
    permission: str
    allowed_workspaces: List[str]

class SettingsRequest(BaseModel):
    lan_access: Optional[bool] = None
    log_on_desktop: Optional[bool] = None

class TerminalCommand(BaseModel):
    command: str
    workspace_id: Optional[str] = None

def get_client_ip(request: Request) -> str:
    """Get client IP, handling proxies."""
    if request.client:
        return request.client.host
    return "unknown"

def is_loopback(ip: str) -> bool:
    return ip in ("127.0.0.1", "::1", "localhost")

# Dependency: get collab user from token (for authenticated endpoints)
async def get_collab_user(request: Request):
    """Validate token from Authorization header or query param.
    Returns None if not authenticated or invalid.
    """
    auth = request.headers.get("Authorization", "")
    token = None
    if auth.startswith("Bearer "):
        token = auth[7:]
    else:
        # Also check query param for WS
        token = request.query_params.get("token")
    if not token:
        return None
    store = get_collab_store()
    user = store.validate_token(token)
    if not user:
        return None
    return {"username": user.username, "permission": user.permission, "allowed_workspaces": user.allowed_workspaces}

async def require_collab_user(request: Request):
    """Require valid collab token (401 if missing/invalid)."""
    user = await get_collab_user(request)
    if not user:
        raise HTTPException(401, "Invalid or expired token")
    return user

async def require_worker(user: Dict = Depends(require_collab_user)):
    """Require worker permission."""
    if user["permission"] != "worker":
        raise HTTPException(403, "Worker permission required")
    return user

# --- Auth endpoints ---
@router.post("/login", response_model=LoginResponse)
async def login(req: LoginRequest, request: Request):
    """Login with username + PIN, returns token."""
    # Rate limiting: max 5 failed attempts per 5 minutes per IP+username
    from collections import defaultdict
    import time
    
    # Rate limiter storage (in production, use Redis)
    if not hasattr(login, '_failed_attempts'):
        login._failed_attempts = defaultdict(list)
    
    store = get_collab_store()
    
    ip = get_client_ip(request)
    key = f"{ip}:{req.username}"
    now = time.time()
    
    # Clean old attempts (older than 5 minutes)
    login._failed_attempts[key] = [
        attempt_time for attempt_time in login._failed_attempts[key]
        if now - attempt_time < 300  # 5 minutes
    ]
    
    # Check if rate limited
    if len(login._failed_attempts[key]) >= 5:
        await audit_event(req.username, "login_failed", {
            "reason": "rate_limited", 
            "ip": ip,
            "attempts": len(login._failed_attempts[key])
        })
        raise HTTPException(429, "Too many login attempts. Please try again later.")
    
    user = store.get_user(req.username)
    if not user:
        await audit_event(req.username, "login_failed", {"reason": "user_not_found", "ip": ip})
        login._failed_attempts[key].append(now)
        raise HTTPException(401, "Invalid credentials")
    
    if not user.check_pin(req.pin):
        await audit_event(req.username, "login_failed", {"reason": "bad_pin", "ip": ip})
        login._failed_attempts[key].append(now)
        raise HTTPException(401, "Invalid credentials")
    
    # Clear failed attempts on successful login
    if key in login._failed_attempts:
        del login._failed_attempts[key]
    
    token = store.create_token(req.username)
    if not token:
        raise HTTPException(500, "Failed to create session")
    
    await audit_login(req.username, token[:8])
    return LoginResponse(
        token=token,
        username=user.username,
        permission=user.permission,
        allowed_workspaces=user.allowed_workspaces,
    )
@router.post("/logout")
async def logout(user: Dict = Depends(require_collab_user)):
    """Revoke current token."""
    store = get_collab_store()
    store.revoke_user_tokens(user["username"])
    await audit_logout(user["username"])
    return {"ok": True}

# --- User management (owner only — called from desktop app via Tauri, no token needed) ---
@router.get("/users")
async def list_users(request: Request):
    """List all collab users (owner only)."""
    store = get_collab_store()
    return {"users": [u.to_safe_dict() for u in store.list_users()]}

@router.post("/users")
async def create_user(req: UserCreate, request: Request):
    store = get_collab_store()
    try:
        user = store.create_user(req.username, req.pin, req.permission, req.allowed_workspaces)
        await audit_event("owner", "user_created", {"username": req.username, "permission": req.permission, "allowed_workspaces": req.allowed_workspaces})
        return user.to_safe_dict()
    except ValueError as e:
        raise HTTPException(400, str(e))

@router.patch("/users/{username}")
async def update_user(username: str, req: UserUpdate, request: Request):
    store = get_collab_store()
    user = store.update_user(username, **{k: v for k, v in req.model_dump().items() if v is not None})
    if not user:
        raise HTTPException(404, "User not found")
    await audit_event("owner", "user_updated", {"username": username, **req.model_dump(exclude_none=True)})
    return user.to_safe_dict()

@router.post("/users/{username}/pin")
async def change_pin(username: str, req: PinChange, request: Request):
    store = get_collab_store()
    user = store.set_pin(username, req.new_pin)
    if not user:
        raise HTTPException(404, "User not found")
    await audit_event("owner", "pin_changed", {"username": username})
    return {"ok": True}

@router.post("/users/{username}/revoke")
async def revoke_user(username: str, request: Request):
    store = get_collab_store()
    if not store.revoke_user(username):
        raise HTTPException(404, "User not found")
    await audit_event("owner", "user_revoked", {"username": username})
    return {"ok": True}

@router.delete("/users/{username}")
async def delete_user(username: str, request: Request):
    store = get_collab_store()
    if not store.delete_user(username):
        raise HTTPException(404, "User not found")
    await audit_event("owner", "user_deleted", {"username": username})
    return {"ok": True}

# --- Settings (owner) ---
@router.get("/settings")
async def get_settings(request: Request):
    store = get_collab_store()
    return store.get_settings()

@router.patch("/settings")
async def update_settings(req: SettingsRequest, request: Request):
    store = get_collab_store()
    updated = {}
    if req.lan_access is not None:
        updated.update(store.set_lan_access(req.lan_access))
    if req.log_on_desktop is not None:
        updated.update(store.set_log_on_desktop(req.log_on_desktop))
    await audit_event("owner", "settings_changed", updated)
    return updated

# --- Remote workspace access ---
@router.get("/workspaces")
async def list_workspaces(user: Dict = Depends(require_collab_user)):
    """List workspaces the collab user can access."""
    store = get_collab_store()
    user_obj = store.get_user(user["username"])
    allowed = user_obj.allowed_workspaces if user_obj else []
    return {"allowed": allowed, "all_workspaces": True}

# --- Remote terminal command injection (worker only) ---
@router.post("/terminals/{tty}/command")
async def inject_command(tty: str, req: TerminalCommand, user: Dict = Depends(require_worker)):
    """Inject a command into a terminal (sidecar PTY or app terminal via relay)."""
    # Check workspace access if specified
    if req.workspace_id:
        store = get_collab_store()
        u = store.get_user(user["username"])
        if u and u.allowed_workspaces and req.workspace_id not in u.allowed_workspaces:
            raise HTTPException(403, "Not allowed in this workspace")
    
    # Use the existing internal functions from main
    try:
        from main import _remote_relay_send, _remote_rust_ttys, send_to_terminal_shell
        
        if tty in _remote_rust_ttys():
            ok = await _remote_relay_send("inject_command", tty=tty, command=req.command, task_id="")
            if not ok:
                raise HTTPException(500, "Relay unavailable")
        else:
            # Try tmux / sidecar path
            await send_to_terminal_shell(tty, req.command)
        
        await audit_command(user["username"], req.workspace_id or "unknown", tty, req.command)
        return {"ok": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(500, f"Failed to inject command: {e}")

# --- Remote terminal raw input (for sidecar PTYs) ---
@router.post("/terminals/{tty}/input")
async def terminal_input(tty: str, data: str = Body(..., embed=True), user: Dict = Depends(require_worker)):
    """Send raw input to a sidecar PTY terminal."""
    from main import pty_sessions
    import os
    
    session = pty_sessions.get(tty)
    if not session or session.master_fd < 0:
        raise HTTPException(404, "Terminal not found or not a sidecar PTY")
    
    try:
        os.write(session.master_fd, data.encode("utf-8", "replace"))
        await audit_command(user["username"], "sidecar", tty, data[:200])
        return {"ok": True}
    except Exception as e:
        raise HTTPException(500, f"Failed to write: {e}")

# --- Audit viewer (owner) ---
@router.get("/audit/{username}")
async def get_audit(username: str, workspace_id: Optional[str] = None, lines: int = 200, request: Request = None):
    """Get recent audit lines for a user (JSONL account record)."""
    store = get_collab_store()
    user_obj = store.get_user(username)
    if not user_obj:
        raise HTTPException(404, "User not found")
    
    path = AUDIT_DIR / f"{username}.jsonl"
    if not path.exists():
        return {"events": []}
    
    out = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            try:
                out.append(json.loads(line))
            except:
                pass
    
    if workspace_id:
        out = [e for e in out if e.get("ws") == workspace_id]
    
    return {"events": out[-lines:]}

@router.get("/audit/{username}/txt")
async def get_audit_txt(username: str, workspace_id: str, lines: int = 200, request: Request = None):
    """Get human-readable .txt audit for a workspace."""
    path = pathlib.Path(workspace_id) / ".tto-collab" / f"{username}-{time.strftime('%Y-%m-%d')}.txt"
    if not path.exists():
        return {"lines": []}
    
    with path.open("r", encoding="utf-8") as f:
        all_lines = f.readlines()
    
    return {"lines": all_lines[-lines:]}

# --- Presence (for owner UI) ---
@router.get("/presence")
async def get_presence(request: Request):
    """Get currently online collab users (owner view)."""
    store = get_collab_store()
    store.sweep_expired_tokens()
    
    now = time.time()
    active = []
    for token, t in store._tokens.items():
        if t.is_valid():
            u = store.get_user(t.username)
            if u:
                active.append({
                    "username": u.username,
                    "permission": u.permission,
                    "token_prefix": token[:8],
                })
    return {"users": active}
