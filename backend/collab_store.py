# backend/collab_store.py — user/token store (stdlib only)
import os, json, hashlib, secrets, time, pathlib
from typing import Dict, List, Optional, Any
from dataclasses import dataclass, asdict, field

COLLAB_DIR = pathlib.Path.home() / ".local" / "share" / "tto" / "collab"
COLLAB_DIR.mkdir(parents=True, exist_ok=True)

USERS_FILE = COLLAB_DIR / "users.json"
TOKENS_FILE = COLLAB_DIR / "tokens.json"
SETTINGS_FILE = COLLAB_DIR / "settings.json"

def _hash_pin(pin: str, salt: Optional[bytes] = None) -> tuple[str, str]:
    """Return (hash_hex, salt_hex) using PBKDF2-HMAC-SHA256 (stdlib)."""
    if salt is None:
        salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode(), salt, 100_000)
    return dk.hex(), salt.hex()

def _verify_pin(pin: str, hash_hex: str, salt_hex: str) -> bool:
    calc, _ = _hash_pin(pin, bytes.fromhex(salt_hex))
    return secrets.compare_digest(calc, hash_hex)

@dataclass
class CollabUser:
    username: str
    pin_hash: str
    pin_salt: str
    permission: str  # "viewer" | "worker"
    allowed_workspaces: List[str]  # empty = all
    created_at: float = field(default_factory=time.time)
    revoked: bool = False

    def check_pin(self, pin: str) -> bool:
        return _verify_pin(pin, self.pin_hash, self.pin_salt)

    def to_safe_dict(self) -> dict:
        return {
            "username": self.username,
            "permission": self.permission,
            "allowed_workspaces": self.allowed_workspaces,
            "created_at": self.created_at,
            "revoked": self.revoked,
        }

@dataclass
class CollabToken:
    token: str
    username: str
    created_at: float = field(default_factory=time.time)
    expires_at: float = field(default_factory=lambda: time.time() + 7 * 86400)

    def is_valid(self) -> bool:
        return time.time() < self.expires_at

class CollabStore:
    def __init__(self):
        self._users: Dict[str, CollabUser] = {}
        self._tokens: Dict[str, CollabToken] = {}
        self._settings: dict = {"lan_access": False, "log_on_desktop": True}
        self._load()

    def _load(self):
        # users
        if USERS_FILE.exists():
            try:
                data = json.loads(USERS_FILE.read_text())
                for u in data.get("users", []):
                    self._users[u["username"]] = CollabUser(**u)
            except Exception:
                pass
        # tokens
        if TOKENS_FILE.exists():
            try:
                data = json.loads(TOKENS_FILE.read_text())
                for t in data.get("tokens", []):
                    self._tokens[t["token"]] = CollabToken(**t)
            except Exception:
                pass
        # settings
        if SETTINGS_FILE.exists():
            try:
                self._settings = json.loads(SETTINGS_FILE.read_text())
            except Exception:
                pass

    def _save_users(self):
        USERS_FILE.write_text(json.dumps({"users": [asdict(u) for u in self._users.values()]}, indent=2))

    def _save_tokens(self):
        TOKENS_FILE.write_text(json.dumps({"tokens": [asdict(t) for t in self._tokens.values()]}, indent=2))

    def _save_settings(self):
        SETTINGS_FILE.write_text(json.dumps(self._settings, indent=2))

    # --- Users ---
    def create_user(self, username: str, pin: str, permission: str = "worker", allowed_workspaces: Optional[List[str]] = None) -> CollabUser:
        if username in self._users:
            raise ValueError("User already exists")
        if len(pin) < 6:
            raise ValueError("PIN must be at least 6 characters")
        if permission not in ("viewer", "worker"):
            raise ValueError("Permission must be 'viewer' or 'worker'")
        h, s = _hash_pin(pin)
        user = CollabUser(username=username, pin_hash=h, pin_salt=s, permission=permission, allowed_workspaces=allowed_workspaces or [])
        self._users[username] = user
        self._save_users()
        return user

    def get_user(self, username: str) -> Optional[CollabUser]:
        u = self._users.get(username)
        return u if u and not u.revoked else None

    def list_users(self) -> List[CollabUser]:
        return [u for u in self._users.values() if not u.revoked]

    def revoke_user(self, username: str) -> bool:
        u = self._users.get(username)
        if not u:
            return False
        u.revoked = True
        # Also invalidate tokens
        to_del = [tok for tok, t in self._tokens.items() if t.username == username]
        for tok in to_del:
            del self._tokens[tok]
        self._save_users()
        self._save_tokens()
        return True

    def delete_user(self, username: str) -> bool:
        if username not in self._users:
            return False
        del self._users[username]
        to_del = [tok for tok, t in self._tokens.items() if t.username == username]
        for tok in to_del:
            del self._tokens[tok]
        self._save_users()
        self._save_tokens()
        return True

    def update_user(self, username: str, **fields) -> Optional[CollabUser]:
        u = self._users.get(username)
        if not u:
            return None
        for k, v in fields.items():
            if hasattr(u, k) and k not in ("username", "pin_hash", "pin_salt"):
                setattr(u, k, v)
        self._save_users()
        return u

    def set_pin(self, username: str, new_pin: str) -> Optional[CollabUser]:
        u = self._users.get(username)
        if not u or u.revoked:
            return None
        if len(new_pin) < 6:
            raise ValueError("PIN must be at least 6 characters")
        h, s = _hash_pin(new_pin)
        u.pin_hash, u.pin_salt = h, s
        self._save_users()
        return u

    # --- Tokens ---
    def create_token(self, username: str) -> Optional[str]:
        u = self.get_user(username)
        if not u:
            return None
        token = secrets.token_urlsafe(32)
        self._tokens[token] = CollabToken(token=token, username=username)
        self._save_tokens()
        return token

    def validate_token(self, token: str) -> Optional[CollabUser]:
        t = self._tokens.get(token)
        if not t or not t.is_valid():
            return None
        u = self.get_user(t.username)
        return u

    def revoke_token(self, token: str) -> bool:
        if token in self._tokens:
            del self._tokens[token]
            self._save_tokens()
            return True
        return False

    def revoke_user_tokens(self, username: str):
        to_del = [tok for tok, t in self._tokens.items() if t.username == username]
        for tok in to_del:
            del self._tokens[tok]
        self._save_tokens()

    def sweep_expired_tokens(self):
        now = time.time()
        to_del = [tok for tok, t in self._tokens.items() if t.expires_at < now]
        for tok in to_del:
            del self._tokens[tok]
        if to_del:
            self._save_tokens()

    # --- Settings ---
    def get_settings(self) -> dict:
        return dict(self._settings)

    def set_lan_access(self, enabled: bool) -> dict:
        self._settings["lan_access"] = enabled
        self._save_settings()
        return dict(self._settings)

    def set_log_on_desktop(self, enabled: bool) -> dict:
        self._settings["log_on_desktop"] = enabled
        self._save_settings()
        return dict(self._settings)

    # --- Lan access check ---
    def is_lan_allowed(self) -> bool:
        return bool(self._settings.get("lan_access", False))

    def is_desktop_log_allowed(self) -> bool:
        return bool(self._settings.get("log_on_desktop", True))

# Singleton
_collab_store: Optional[CollabStore] = None

def get_collab_store() -> CollabStore:
    global _collab_store
    if _collab_store is None:
        _collab_store = CollabStore()
    return _collab_store
