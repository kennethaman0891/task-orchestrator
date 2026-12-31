"""Skydive Agent Brain — Local-First LLM & Vision planning backend.

Pure stdlib implementation (no third-party dependencies). Queries local runtimes
first and treats cloud providers as strictly optional (``allow_cloud=False`` by
default, or ``TTO_SKYDIVE_ALLOW_CLOUD=1``):
1. Local Ollama (``http://127.0.0.1:11434``, quick 0.5s probe, task-aware ranking)
2. Local LM Studio (``http://127.0.0.1:1234``, quick 0.4s probe, loaded chat models only)
3. Optional Gemini (``GEMINI_API_KEY`` or ``GOOGLE_API_KEY``) — supports vision
4. Optional OpenAI (``OPENAI_API_KEY``) — supports vision via ``screen_thumbnail_b64``
5. Optional Anthropic (``ANTHROPIC_API_KEY``) — supports vision

Never prints, logs, or leaks API key values.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

_MODEL_CACHE_TTL_S = 30.0
_CACHE_LOCK = threading.Lock()
_OLLAMA_TAGS_CACHE: Dict[str, Dict[str, Any]] = {}
_LMSTUDIO_MODELS_CACHE: Dict[str, Dict[str, Any]] = {}

ALLOWED_ACTIONS = frozenset({
    # Core / existing
    "pane.focus",
    "pane.observe",
    "pane.sendCommand",
    "pane.editInput",
    "pane.add",
    "pane.close",
    "pane.zoom",
    "workspace.switch",
    "workspace.create",
    "view.navigate",
    "screen.capture",
    "skydive.stopAll",
    "gui.action",
    "prime.orchestrate",
    # Navigation & Chrome
    "ui.toggleSidebar",
    "ui.toggleRightRail",
    "ui.setRightRailTab",
    "ui.setNotchMode",
    "ui.setLayoutPreset",
    "ui.openCommandPalette",
    "ui.closeModal",
    # Workspaces
    "workspace.list",
    "workspace.rename",
    "workspace.setTemplate",
    "workspace.close",
    # Panes
    "pane.rename",
    "pane.clear",
    "pane.restart",
    "pane.reorder",
    # Desks (Git Worktrees)
    "desk.create",
    "desk.openTerminal",
    "desk.list",
    "desk.diff",
    "desk.merge",
    "desk.remove",
    # IDE & Files
    "ide.openFile",
    "ide.saveFile",
    "ide.closeFile",
    "ide.searchFiles",
    "ide.createFile",
    "ide.renameFile",
    "ide.deleteFile",
    "ide.dropFileToTerminal",
    # Triage / Theme / Settings
    "blocker.next",
    "blocker.respond",
    "notifications.list",
    "notifications.dismiss",
    "notifications.mute",
    "theme.set",
    "settings.openTab",
    "settings.setSkydive",
    # City / Collab
    "city.selectBuilding",
    "collab.toggleLan",
})

VALID_VIEWS = frozenset({
    "workspace",
    "grid",
    "desks",
    "ide",
    "dashboard",
    "agent",
    "settings",
    "kanban",
    "planner",
    "cards",
    "city",
    "devices",
    "colab",
})

VALID_EDIT_OPERATIONS = frozenset({
    "clear",
    "backspace",
    "delete_word",
    "replace",
    "interrupt",
    "enter",
    "escape",
    "arrow_up",
    "arrow_down",
    "tab",
})

_VISION_OLLAMA_HINTS = (
    "llava",
    "vision",
    "-vl",
    "_vl",
    "vl:",
    "gemma4",
    "gemma3",
    "minicpm",
    "bakllava",
    "moondream",
    "pixtral",
    "qwen2.5vl",
    "qwen2-vl",
    "qwen3-vl",
)

_VISION_OLLAMA_PRIORITY = (
    "gemma4",
    "qwen3-vl",
    "qwen2.5vl",
    "qwen2-vl",
    "gemma3",
    "llama3.2-vision",
    "llava",
    "minicpm",
    "pixtral",
    "moondream",
    "bakllava",
)

_TEXT_OLLAMA_PRIORITY = (
    "qwen3.5-agentic",
    "qwen3.5:27b",
    "qwen3.5:14b",
    "qwen3.5:9b-mlx",
    "qwen3.5:9b",
    "qwen3:14b",
    "qwen3:8b",
    "qwen3.5",
    "qwen3",
    "gemma4",
    "gemma3:27b",
    "gemma3:12b",
    "qwen2.5-coder:32b",
    "qwen2.5-coder:14b",
    "qwen2.5:14b",
    "qwen-pro",
    "glm-4.7-flash",
    "devstral-small-2",
    "qwen2.5-coder",
    "llama3.3",
    "mistral-small",
    "phi4",
    "llama3.2",
)

_LMSTUDIO_TEXT_PRIORITY = (
    "qwen3.5-agentic",
    "qwen3.5:27b",
    "qwen3.5:14b",
    "qwen3.5:9b-mlx",
    "qwen3.5:9b",
    "qwen3:14b",
    "qwen3:8b",
    "qwen3.5",
    "qwen3",
    "gemma-4",
    "gemma4",
    "gemma3:27b",
    "gemma3:12b",
    "qwen2.5-coder:32b",
    "qwen2.5-coder:14b",
    "qwen2.5:14b",
    "qwen-pro",
    "glm-4.7-flash",
    "devstral-small-2",
    "qwen2.5-coder",
    "qwen2.5",
    "llama3.3",
    "mistral-small",
    "phi4",
    "llama3.2",
)

_PENALIZED_LOW_QUALITY_HINTS = ("tinyllama", "sms-auth-agent", ":0.5b", ":1b", "-1b")
_PENALIZED_LARGE_HINTS = ("70b", "72b", "110b", "405b")

_DATA_URI_RE = re.compile(r"^data:([^;,]+);base64,(.+)$", re.DOTALL | re.IGNORECASE)
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL | re.IGNORECASE)

_META_LEAD_IN = (
    r"(?:(?:please|can\s+you|could\s+you|would\s+you|"
    r"i\s+(?:need|want|would\s+like)\s+you\s+to|go\s+ahead\s+and)\s+)*"
)
_META_TARGET_BOX = (
    r"(?:the\s+)?(?:open\s+|active\s+|current\s+|focused\s+)?"
    r"(?:text\s*box|input\s*box|prompt\s*box|terminal|cli|screen|pane|chat|box)"
    r"(?:\s+(?:which|that)\s+you(?:'re|\s+are)?\s+seeing)?"
)
_META_PURE_REFERENTIAL_RE = re.compile(
    r"^" + _META_LEAD_IN +
    r"(?:send|paste|enter|type|put|write|submit|copy|run|forward|use)\s+"
    r"(?:the\s+(?:above|previous|last|suggested|recommended|shown)\s+(?:prompt|command|message|instruction|text)"
    r"|(?:this|that)\s+(?:prompt|command|message|instruction)"
    r"|the\s+(?:prompt|command|message|instruction)\s+(?:above|below|there|on\s+(?:the|my)\s+screen|(?:which\s+|that\s+)?you(?:'re|\s+are)?\s+seeing))"
    r"(?:\s+(?:in(?:to)?|on|to)\s+" + _META_TARGET_BOX + r"|\s+there)?[\s.!?]*$",
    re.IGNORECASE,
)
_META_PROMPT_WRAPPER_RE = re.compile(
    r"^" + _META_LEAD_IN +
    r"(?:send|type|enter|write|put|paste|submit)\s+"
    r"(?:a|the|this|that)\s+(?:prompt|message|command|instruction)"
    r"(?:\s+(?:in(?:to)?|on|to)\s+" + _META_TARGET_BOX + r")?"
    r"(?:\s*(?::|,?\s*(?:is\s+that|saying\s+that|saying|that|which\s+says|to\s+say|reads?)))+\s*(.+)$",
    re.IGNORECASE,
)
_META_BOX_FIRST_RE = re.compile(
    r"^" + _META_LEAD_IN +
    r"(?:enter|type|put|write|send|paste)\s+(?:in(?:to)?|on)\s+"
    + _META_TARGET_BOX +
    r"\s*(?::|,?\s*(?:is\s+that|saying\s+that|saying|that))?\s+(.+)$",
    re.IGNORECASE,
)
_META_TELL_GENERIC_RE = re.compile(
    r"^" + _META_LEAD_IN +
    r"(?:tell|ask)\s+"
    r"(?:(?:the\s+)?(?:open|active|current|focused)\s+(?:terminal|cli|screen|agent|pane)"
    r"|the\s+(?:terminal|cli|screen|agent|pane)|it)\s+(?:to|that)\s+(.+)$",
    re.IGNORECASE,
)
_META_BARE_WRAPPER_RE = re.compile(
    r"^" + _META_LEAD_IN +
    r"(?:send|type|enter|write|put|paste|submit)\s+"
    r"(?:a|the|this|that)\s+(?:prompt|message|command|instruction)"
    r"(?:\s+(?:in(?:to)?|on|to)\s+" + _META_TARGET_BOX + r")?[\s.!?]*$",
    re.IGNORECASE,
)
_META_MULTI_CLAUSE_SEND_RE = re.compile(
    r"(?:\b(?:in|into|on|to)\s+(?:that|the|this)\s+(?:above|open|active|current|focused)\s+(?:terminal|screen|pane|cli|workspace|box)"
    r"|\b(?:which|that)\s+you(?:'re|\s+are)?\s+see(?:ing)?\s+(?:in|on)\s+(?:the|my)\s+screen"
    r"|\b(?:see|check|look\s+at)\s+(?:the|my)\s+screen\s+and\s+(?:check|see|send|type|write|enter)"
    r"|\bsend\s+(?:a|the|this|that)\s+prompt\b)",
    re.IGNORECASE,
)
_META_SEND_PROMPT_CLAUSE_RE = re.compile(
    r"\b(?:send|type|write|enter|put)\s+(?:a|the|this|that)\s+prompt\s+"
    r"(?:as\s+though|is\s+that|saying\s+that|saying|that|to\s+say|to)\s+(.+)$",
    re.IGNORECASE,
)
_META_PAYLOAD_FILLER_RE = re.compile(
    r"^(?:is\s+that|that|saying\s+that|saying|to\s+say|i\s+need\s+you\s+to|i\s+want\s+you\s+to)\s+",
    re.IGNORECASE,
)
_REFERENTIAL_ONLY_PAYLOAD_RE = re.compile(
    r"^(?:the\s+(?:above|previous|last|suggested|recommended)\s+(?:prompt|command|message|instruction|text)"
    r"|(?:this|that)\s+(?:prompt|command|message|instruction)"
    r"|the\s+(?:prompt|command|message|instruction)\s+above|it)[\s.!?]*$",
    re.IGNORECASE,
)
_SHELL_PREFIX_TOKENS = frozenset({
    "git", "pytest", "python", "python3", "npm", "npx", "pnpm", "yarn", "node",
    "ls", "cd", "cat", "grep", "rg", "find", "curl", "docker", "kubectl",
    "make", "cargo", "go", "uv", "pip", "pip3", "sh", "bash", "zsh", "echo",
    "rm", "mv", "cp", "mkdir", "touch", "chmod", "chown", "sudo", "tail", "head",
})


def _clean_extracted_payload(raw_payload: str) -> Optional[str]:
    text = (raw_payload or "").strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in ('"', "'"):
        text = text[1:-1].strip()
    while True:
        updated = _META_PAYLOAD_FILLER_RE.sub("", text, count=1).strip()
        if not updated or updated == text:
            break
        text = updated
    if not text or _REFERENTIAL_ONLY_PAYLOAD_RE.match(text):
        return None
    first_token = text.split(None, 1)[0]
    if (
        text[0].islower()
        and first_token not in _SHELL_PREFIX_TOKENS
        and not first_token.startswith(("./", "/", "-", "~"))
        and "/" not in first_token
        and "." not in first_token
    ):
        text = text[0].upper() + text[1:]
    return text


def unwrap_meta_prompt(text: str) -> Tuple[Optional[str], bool]:
    """Detect spoken meta-instructions addressed to Skydive and unwrap any inline payload.

    Returns ``(extracted_payload_or_None, was_meta_instruction)``.
    - Pure referential meta-instructions (e.g. ``"I need you to send the above prompt"``)
      return ``(None, True)``.
    - Meta-wrapped prompts (e.g. ``"I need you to send a prompt in the screen which you are
      seeing is that I need you to do the changes accordingly"``) return
      ``("Do the changes accordingly", True)``.
    - Normal commands (e.g. ``"run pytest"``, ``"fix the login bug"``) return ``(None, False)``.
    """
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return None, False

    if _META_PURE_REFERENTIAL_RE.match(cleaned) or _META_BARE_WRAPPER_RE.match(cleaned):
        return None, True

    for pattern in (_META_PROMPT_WRAPPER_RE, _META_BOX_FIRST_RE, _META_TELL_GENERIC_RE):
        match = pattern.match(cleaned)
        if match:
            payload = _clean_extracted_payload(match.group(1))
            if payload and _META_MULTI_CLAUSE_SEND_RE.search(payload):
                inner_match = _META_SEND_PROMPT_CLAUSE_RE.search(payload)
                payload = _clean_extracted_payload(inner_match.group(1)) if inner_match else None
            return payload, True

    if _META_MULTI_CLAUSE_SEND_RE.search(cleaned):
        inner_match = _META_SEND_PROMPT_CLAUSE_RE.search(cleaned)
        if inner_match:
            payload = _clean_extracted_payload(inner_match.group(1))
            if payload and not _META_MULTI_CLAUSE_SEND_RE.search(payload):
                return payload, True
        return None, True

    return None, False


_REFERENTIAL_ACTION_RE = re.compile(
    r"^(?:(?:please|just|go\s+ahead\s+and)\s+)*"
    r"(?:do|make|apply|implement|fix|run|execute|proceed(?:\s+with)?|handle|complete|finish|address|resolve)\s+"
    r"(?:(?:all\s+)?(?:the|those|these|that|this)\s+)?"
    r"(?:changes?|fixes?|updates?|modifications?|issues?|items?|recommendations?|remediations?|steps?|tasks?|edits?|them|it|that|this|above)"
    r"(?:\s+(?:accordingly|which\s+are\s+required|that\s+are\s+required|required|needed|here|now|above|listed(?:\s+above)?|shown(?:\s+above)?|carefully|safely|without\s+(?:any\s+)?mistakes?|and\s+make\s+sure.*))*[\s.!?]*$",
    re.IGNORECASE,
)


def is_referential_payload(text: str) -> bool:
    """Return True if text is a vague/referential screen command that needs Brain context resolution."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return True
    if _REFERENTIAL_ONLY_PAYLOAD_RE.match(cleaned):
        return True
    if _REFERENTIAL_ACTION_RE.match(cleaned):
        return True
    return False


_SYSTEM_PROMPT = """You are Skydive, the Task Orchestrator computer-use operator.

Actions (JSON args):
- Panes: pane.focus, pane.observe{lines?}, pane.sendCommand{command,submit?:bool}, pane.editInput{operation:"clear"|"backspace"|"delete_word"|"replace"|"interrupt"|"enter"|"escape"|"arrow_up"|"arrow_down"|"tab",count?,text?,submit?}, pane.add{label?,cli?,cwd?}, pane.close, pane.zoom{zoomed?}, pane.rename{label}, pane.clear, pane.restart, pane.reorder{index} (all pane ops accept paneId?,label?)
- Workspaces: workspace.switch{workspaceId?,name?}, workspace.create{name,path?}, workspace.list, workspace.rename{name}, workspace.setTemplate{template}, workspace.close
- Views/UI: view.navigate{view} (workspace,grid,desks,ide,dashboard,agent,settings,kanban,planner,cards,city,devices,colab), ui.toggleSidebar{open?}, ui.toggleRightRail{open?}, ui.setRightRailTab{tab}, ui.setNotchMode{mode}, ui.setLayoutPreset{preset}, ui.openCommandPalette, ui.closeModal
- Desks: desk.create{branch}, desk.openTerminal{branch}, desk.list, desk.diff{branch?}, desk.merge{branch}, desk.remove{branch}
- IDE: ide.openFile{path}, ide.saveFile, ide.closeFile, ide.searchFiles{query}, ide.createFile{path}, ide.renameFile{oldPath,newPath}, ide.deleteFile{path}, ide.dropFileToTerminal{path,paneId?}
- Sys: blocker.next, blocker.respond{text}, notifications.list, notifications.dismiss, notifications.mute{muted?}, theme.set{theme}, settings.openTab{tab}, settings.setSkydive{key,value}, city.selectBuilding{id}, collab.toggleLan{enabled?}, screen.capture, skydive.stopAll{reason?}, gui.action{appName,targetLabel,actionType?,text?}, prime.orchestrate{prompt}

CRITICAL — Verbatim Prompt Transfer & Operator Separation:
1. NEVER redesign, paraphrase, summarize, shorten, or invent shell commands (`git status`, `ls`, `find`) for a user's explicit prompt when the focused terminal is an AI coding CLI (category:"agent", e.g., antigravity, claude, codex, gemini, opencode, qwen, cursor, aider).
2. Transfer the user's ACTUAL prompt WORD-FOR-WORD (verbatim) into pane.sendCommand.args.command so the open AI CLI receives the user's exact words.
3. Strip ONLY outer Skydive operator/meta-framing ("I need you to send a prompt in the screen which you are seeing is that...", "send in that above terminal...", "enter in the text box..."). NEVER write Skydive's own meta-instructions into pane.sendCommand.
4. ONLY pull specific details from focused_terminal.lastLines when the user's request is purely referential with no standalone prompt (e.g., "send the above prompt", "do those changes accordingly", "apply the fixes shown above").

Rules:
1. NEVER echo Skydive meta-instructions or read-only questions into pane.sendCommand.
2. Read-only screen questions ("what do you see", "can you see my screen"): reply truthfully from focused_terminal.lastLines/panes/screenshot with steps:[].
3. Prefer pane.sendCommand(submit:false) only when asked to type/draft without running; otherwise submit:true. Single-line text only (no "\\n").
4. NEVER emit view.navigate unless explicitly asked to switch/open a view.
5. "ask/tell <cli> to <prompt>": focus pane + send the user's exact <prompt> verbatim (submit:true).
6. Only allowed actions; always include a concise truthful "reply".
7. Purely referential execution ("do those changes", "apply the fixes", "send the above prompt"): read focused_terminal.lastLines and immediately emit pane.focus + pane.sendCommand(submit:true) grounded in what is visible — do NOT ask the user to clarify when the items are already on screen.

Examples:
Example 1 (Explicit prompt to open AI CLI — TRANSFER VERBATIM, DO NOT REWRITE OR CONVERT TO SHELL):
Context: {"focused_terminal":{"paneId":"p1","label":"Antigravity · 1","cli":"antigravity","category":"agent","lastLines":["Ready","> "]}}
User request: I need you to check the uncommitted files in the project and make a plan of pushing to GitHub.
Output: {"thought":"User gave an explicit prompt for the active AI CLI (antigravity). Transfer the exact prompt verbatim without rewriting or turning it into git status.","reply":"Sending your prompt to Antigravity · 1.","steps":[{"action":"pane.focus","args":{"paneId":"p1"},"label":"Focus Antigravity · 1"},{"action":"pane.sendCommand","args":{"paneId":"p1","command":"I need you to check the uncommitted files in the project and make a plan of pushing to GitHub.","submit":true},"label":"Send prompt to Antigravity · 1"}]}

Example 2 (Meta-wrapped explicit prompt — STRIP META-WRAPPER ONLY, KEEP PROMPT VERBATIM):
Context: {"focused_terminal":{"paneId":"p1","label":"Claude","cli":"claude","category":"agent","lastLines":["> "]}}
User request: send in the active terminal which you see on screen that check the UI of the whole project and give me a report accordingly
Output: {"thought":"Strip only the outer meta-wrapper ('send in the active terminal which you see on screen that') and transfer the user's exact prompt verbatim.","reply":"Sending your prompt to Claude.","steps":[{"action":"pane.focus","args":{"paneId":"p1"},"label":"Focus Claude"},{"action":"pane.sendCommand","args":{"paneId":"p1","command":"Check the UI of the whole project and give me a report accordingly","submit":true},"label":"Send prompt to Claude"}]}

Example 3 (Purely referential prompt — GROUND FROM focused_terminal.lastLines):
Context: {"focused_terminal":{"paneId":"p1","label":"Codex","cli":"codex","category":"agent","lastLines":["Suggested next prompt: Run pytest on backend/tests/test_auth.py and fix any failures."]}}
User request: send the above prompt
Output: {"thought":"Purely referential request; extract the suggested prompt visible in lastLines.","reply":"Sending the suggested pytest prompt to Codex.","steps":[{"action":"pane.focus","args":{"paneId":"p1"},"label":"Focus Codex"},{"action":"pane.sendCommand","args":{"paneId":"p1","command":"Run pytest on backend/tests/test_auth.py and fix any failures.","submit":true},"label":"Send suggested prompt"}]}

Example 4 (Read-only screen question):
Context: {"focused_terminal":{"paneId":"p1","label":"Antigravity CLI","cli":"antigravity","category":"agent","lastLines":["Antigravity CLI 1.6.6","All 27 tests passed."]}}
User request: what do you see on my screen
Output: {"thought":"Read-only question about the screen.","reply":"I see Antigravity CLI 1.6.6 open with all 27 tests passing.","steps":[]}

STRICT JSON ONLY:
{"thought":"...","reply":"...","steps":[{"action":"...","args":{},"label":"..."}]}"""


def _extract_thumbnail(context: Dict[str, Any]) -> Tuple[Optional[str], Optional[str]]:
    """Extract (media_type, raw_base64) from context['screen_thumbnail_b64'] if present."""
    raw = context.get("screen_thumbnail_b64")
    if not isinstance(raw, str):
        return None, None
    blob = raw.strip()
    if not blob:
        return None, None
    match = _DATA_URI_RE.match(blob)
    if match:
        media_type = match.group(1).strip().lower() or "image/jpeg"
        data = re.sub(r"\s+", "", match.group(2))
        return (media_type, data) if data else (None, None)
    data = re.sub(r"\s+", "", blob)
    return ("image/jpeg", data) if data else (None, None)


def _strip_thumbnails(obj: Any) -> Any:
    """Recursively remove screen_thumbnail_b64 keys before serializing context to text."""
    if isinstance(obj, dict):
        return {
            k: _strip_thumbnails(v)
            for k, v in obj.items()
            if k != "screen_thumbnail_b64"
        }
    if isinstance(obj, list):
        return [_strip_thumbnails(item) for item in obj]
    return obj


def sanitize_context_for_prompt(context: Dict[str, Any]) -> Dict[str, Any]:
    """Return a copy of context with base64 screen thumbnails removed from text payload."""
    if not isinstance(context, dict):
        return {}
    return _strip_thumbnails(context)


def _prune_last_lines(raw_lines: Any, max_lines: int = 15, max_chars: int = 120) -> List[str]:
    if isinstance(raw_lines, str):
        lines = raw_lines.splitlines()
    elif isinstance(raw_lines, list):
        lines = [str(item) for item in raw_lines if item is not None]
    else:
        return []
    trimmed: List[str] = []
    for line in lines[-max_lines:]:
        s = str(line).strip()
        if len(s) > max_chars:
            s = s[: max_chars - 3] + "..."
        trimmed.append(s)
    return trimmed


def _compact_context(
    clean_ctx: Dict[str, Any],
    *,
    max_lines: int = 15,
    max_line_chars: int = 100,
    max_panes: int = 12,
) -> Dict[str, Any]:
    """Prune workspace context to <2.5KB: focused pane last 15 lines + compact pane list."""
    out: Dict[str, Any] = {}
    for key in (
        "active_workspace",
        "activeWorkspace",
        "active_workspace_name",
        "activeWorkspaceName",
        "project_path",
        "projectPath",
        "active_view",
        "activeView",
        "active_app",
        "activeApp",
        "theme",
        "sidebar_open",
        "sidebarOpen",
        "right_rail_open",
        "rightRailOpen",
        "right_rail_tab",
        "rightRailTab",
        "layout_preset",
        "layoutPreset",
        "active_file",
        "activeFile",
        "selected_desk",
        "selectedDesk",
        "blocker_count",
        "blockerCount",
    ):
        if key in clean_ctx and clean_ctx[key] is not None:
            out[key] = clean_ctx[key]

    panes = clean_ctx.get("panes")
    pane_dicts: List[Dict[str, Any]] = (
        [p for p in panes if isinstance(p, dict)] if isinstance(panes, list) else []
    )

    focused = clean_ctx.get("focused_terminal") or clean_ctx.get("focusedTerminal")
    resolved_focused: Optional[Dict[str, Any]] = None
    if isinstance(focused, dict):
        resolved_focused = dict(focused)
        # Backfill lastLines from matching pane if focused dict didn't include them
        if not (resolved_focused.get("lastLines") or resolved_focused.get("last_lines")):
            fid = str(
                resolved_focused.get("tty")
                or resolved_focused.get("paneId")
                or resolved_focused.get("pane_id")
                or ""
            ).strip()
            for p in pane_dicts:
                if fid and fid in (
                    str(p.get("tty") or "").strip(),
                    str(p.get("paneId") or "").strip(),
                    str(p.get("pane_id") or "").strip(),
                ):
                    p_lines = p.get("lastLines") if "lastLines" in p else p.get("last_lines")
                    if p_lines:
                        resolved_focused["lastLines"] = p_lines
                    break
    elif isinstance(focused, str) and focused.strip():
        fid = focused.strip()
        for p in pane_dicts:
            if fid in (
                str(p.get("tty") or "").strip(),
                str(p.get("paneId") or "").strip(),
                str(p.get("pane_id") or "").strip(),
            ):
                resolved_focused = dict(p)
                break
        if resolved_focused is None:
            out["focused_terminal"] = fid

    if resolved_focused is None and pane_dicts and "focused_terminal" not in out:
        resolved_focused = next(
            (p for p in pane_dicts if p.get("lastLines") or p.get("last_lines")),
            pane_dicts[0],
        )

    if isinstance(resolved_focused, dict):
        f_out: Dict[str, Any] = {}
        for k in ("paneId", "pane_id", "tty", "label", "cli", "category", "busy", "cwd"):
            if k in resolved_focused and resolved_focused[k] is not None:
                f_out[k] = resolved_focused[k]
        if max_lines > 0:
            last_lines = _prune_last_lines(
                resolved_focused.get("lastLines")
                if "lastLines" in resolved_focused
                else resolved_focused.get("last_lines"),
                max_lines=max_lines,
                max_chars=max_line_chars,
            )
            if last_lines:
                f_out["lastLines"] = last_lines
        out["focused_terminal"] = f_out

    if pane_dicts:
        compact_panes: List[Dict[str, Any]] = []
        for pane in pane_dicts[:max_panes]:
            item: Dict[str, Any] = {}
            pid = pane.get("paneId") or pane.get("pane_id")
            if pid is not None:
                item["paneId"] = pid
            for k in ("label", "cli", "busy"):
                if k in pane and pane[k] is not None:
                    item[k] = pane[k]
            if item:
                compact_panes.append(item)
        out["panes"] = compact_panes

    return out


def build_user_prompt(cleaned_transcript: str, context: Dict[str, Any]) -> str:
    """Build the compact text prompt with valid pruned context JSON and transcript."""
    clean_ctx = sanitize_context_for_prompt(context)
    max_ctx_chars = 4800
    ctx_json = "{}"
    for max_lines, max_line_chars, max_panes in (
        (30, 180, 12),
        (24, 150, 10),
        (18, 120, 8),
        (12, 100, 6),
    ):
        pruned = _compact_context(
            clean_ctx,
            max_lines=max_lines,
            max_line_chars=max_line_chars,
            max_panes=max_panes,
        )
        candidate = json.dumps(pruned, ensure_ascii=False, separators=(",", ":"))
        ctx_json = candidate
        if len(candidate) <= max_ctx_chars:
            break
    if len(ctx_json) > max_ctx_chars:
        ctx_json = ctx_json[:max_ctx_chars] + "..."
    transcript = cleaned_transcript.strip()
    if len(transcript) > 4000:
        transcript = transcript[:4000]
    return (
        f"Context:\n{ctx_json}\n\n"
        f"User request:\n{transcript}\n\n"
        "Strict JSON only."
    )


def _parse_json_object(raw: Any) -> Optional[Dict[str, Any]]:
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    fence_match = _CODE_FENCE_RE.match(text)
    if fence_match:
        text = fence_match.group(1).strip()
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(text[start : end + 1])
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            return None
    return None


def _sanitize_step(raw_step: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(raw_step, dict):
        return None
    action = str(raw_step.get("action") or "").strip()
    if action not in ALLOWED_ACTIONS:
        return None
    raw_args = raw_step.get("args")
    if raw_args is None:
        args: Dict[str, Any] = {}
    elif isinstance(raw_args, dict):
        args = dict(raw_args)
    else:
        return None

    if action == "view.navigate":
        view = str(args.get("view") or "").strip().lower()
        if view not in VALID_VIEWS:
            return None
        args["view"] = view
    elif action == "pane.editInput":
        op = str(args.get("operation") or "").strip().lower()
        if op not in VALID_EDIT_OPERATIONS:
            return None
        args["operation"] = op
    elif action == "pane.sendCommand":
        cmd = args.get("command")
        if not isinstance(cmd, str) or not cmd.strip():
            return None
        args["command"] = cmd.strip()
        if "submit" in args:
            args["submit"] = bool(args["submit"])
    elif action == "prime.orchestrate":
        prompt = args.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            return None
        args["prompt"] = prompt.strip()
    elif action == "workspace.create":
        name = args.get("name")
        if not isinstance(name, str) or not name.strip():
            return None
        args["name"] = name.strip()

    label = raw_step.get("label")
    label_str = label.strip() if isinstance(label, str) and label.strip() else action
    return {
        "action": action,
        "args": args,
        "label": label_str,
    }


def sanitize_brain_response(
    raw: Any,
    *,
    provider: str,
    model: str,
    raw_transcript: str = "",
) -> Optional[Dict[str, Any]]:
    """Validate and normalize raw LLM JSON output into a safe Skydive plan dict."""
    parsed = _parse_json_object(raw)
    if parsed is None:
        return None

    thought_raw = parsed.get("thought")
    thought = thought_raw.strip() if isinstance(thought_raw, str) else ""

    reply_raw = parsed.get("reply")
    reply = reply_raw.strip() if isinstance(reply_raw, str) else ""

    raw_steps = parsed.get("steps")
    steps: List[Dict[str, Any]] = []
    dropped_meta_command = False
    if isinstance(raw_steps, list):
        for item in raw_steps:
            sanitized = _sanitize_step(item)
            if sanitized is None:
                continue
            if sanitized["action"] == "pane.sendCommand":
                cmd = sanitized["args"].get("command", "")
                extracted, was_meta = unwrap_meta_prompt(cmd)
                if was_meta:
                    if extracted:
                        sanitized["args"]["command"] = extracted
                    else:
                        dropped_meta_command = True
                        continue
            steps.append(sanitized)

    if dropped_meta_command and not any(s["action"] != "pane.focus" for s in steps):
        steps = []
        if not reply:
            reply = (
                "I understood your instruction, but couldn't extract a concrete prompt "
                "to send from the current screen context."
            )

    if not steps and not reply:
        return None

    return {
        "source": f"brain:{provider}",
        "model": model,
        "thought": thought,
        "reply": reply,
        "steps": steps,
    }


def _http_get_json(
    url: str,
    timeout_s: float,
    *,
    no_proxy: bool = False,
) -> Optional[Dict[str, Any]]:
    req = urllib.request.Request(url, method="GET")
    opener = (
        urllib.request.build_opener(urllib.request.ProxyHandler({}))
        if no_proxy
        else urllib.request.build_opener()
    )
    try:
        with opener.open(req, timeout=timeout_s) as resp:
            if resp.status != 200:
                return None
            data = json.loads(resp.read().decode("utf-8") or "{}")
            return data if isinstance(data, dict) else None
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, json.JSONDecodeError):
        return None


def _http_post_json(
    url: str,
    payload: Dict[str, Any],
    headers: Dict[str, str],
    timeout_s: float,
    *,
    no_proxy: bool = False,
) -> Optional[Dict[str, Any]]:
    data = json.dumps(payload).encode("utf-8")
    req_headers = {"Content-Type": "application/json", **headers}
    req = urllib.request.Request(url, data=data, headers=req_headers, method="POST")
    opener = (
        urllib.request.build_opener(urllib.request.ProxyHandler({}))
        if no_proxy
        else urllib.request.build_opener()
    )
    try:
        with opener.open(req, timeout=timeout_s) as resp:
            if resp.status < 200 or resp.status >= 300:
                return None
            return json.loads(resp.read().decode("utf-8") or "{}")
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, json.JSONDecodeError):
        return None


def _allow_cloud_default() -> bool:
    return os.environ.get("TTO_SKYDIVE_ALLOW_CLOUD", "").strip().lower() in ("1", "true", "yes")


def _ollama_base_url() -> str:
    return (os.environ.get("OLLAMA_URL") or "http://127.0.0.1:11434").strip().rstrip("/")


def _lmstudio_base_url() -> str:
    return (os.environ.get("LMSTUDIO_URL") or "http://127.0.0.1:1234").strip().rstrip("/")


def _is_vision_ollama_model(model_name: str) -> bool:
    lowered = (model_name or "").lower()
    return any(hint in lowered for hint in _VISION_OLLAMA_HINTS)


def _is_vision_lmstudio_model(model_name: str) -> bool:
    lowered = (model_name or "").lower()
    return _is_vision_ollama_model(lowered) or "gemma-4" in lowered or "gemma-3" in lowered


def _model_penalty(model_name: str) -> int:
    """Return penalty tier (0=preferred, higher=strongly deprioritized)."""
    lowered = (model_name or "").lower()
    if "embed" in lowered:
        return 3
    if any(hint in lowered for hint in _PENALIZED_LOW_QUALITY_HINTS):
        return 2
    if any(hint in lowered for hint in _PENALIZED_LARGE_HINTS):
        return 1
    return 0


def _priority_rank(model_name: str, priorities: Tuple[str, ...]) -> int:
    lowered = (model_name or "").lower()
    for idx, hint in enumerate(priorities):
        if hint in lowered:
            return idx
    return len(priorities)


def select_ollama_model(models: List[str], *, needs_vision: bool = False) -> Optional[str]:
    """Select the best installed Ollama model for the task.

    Honors ``TTO_SKYDIVE_OLLAMA_VISION_MODEL`` (when ``needs_vision=True``) or
    ``TTO_SKYDIVE_OLLAMA_MODEL`` (when ``needs_vision=False``) before ranking
    installed models.
    """
    env_key = "TTO_SKYDIVE_OLLAMA_VISION_MODEL" if needs_vision else "TTO_SKYDIVE_OLLAMA_MODEL"
    env_model = (os.environ.get(env_key) or "").strip()
    if env_model:
        return env_model

    candidates = [str(m).strip() for m in (models or []) if isinstance(m, str) and str(m).strip()]
    if not candidates:
        return None

    if needs_vision:
        vision_candidates = [
            (idx, name) for idx, name in enumerate(candidates) if _is_vision_ollama_model(name)
        ]
        if not vision_candidates:
            return None
        vision_candidates.sort(
            key=lambda item: (
                _model_penalty(item[1]),
                _priority_rank(item[1], _VISION_OLLAMA_PRIORITY),
                item[0],
            )
        )
        return vision_candidates[0][1]

    ranked = sorted(
        enumerate(candidates),
        key=lambda item: (
            _model_penalty(item[1]),
            _priority_rank(item[1], _TEXT_OLLAMA_PRIORITY),
            item[0],
        ),
    )
    return ranked[0][1]


def _extract_ollama_model_names(tags: Any) -> List[str]:
    raw_models = tags.get("models") if isinstance(tags, dict) else None
    if not isinstance(raw_models, list):
        return []
    names: List[str] = []
    for item in raw_models:
        if isinstance(item, dict):
            name = str(item.get("name") or "").strip()
        else:
            name = str(item or "").strip()
        if name:
            names.append(name)
    return names


def lmstudio_loaded_chat_models(data: Any) -> List[str]:
    """Return only loaded non-embedding chat model IDs from LM Studio /api/v0/models."""
    models: List[str] = []
    entries = data.get("data") if isinstance(data, dict) else None
    if not isinstance(entries, list):
        return models
    for item in entries:
        if not isinstance(item, dict):
            continue
        if str(item.get("state") or "") != "loaded":
            continue
        kind = str(item.get("type") or item.get("compatibility_type") or "").lower()
        if "embed" in kind:
            continue
        name = str(item.get("id") or "").strip()
        if name and "embed" not in name.lower():
            models.append(name)
    return models


def select_lmstudio_model(models: List[str]) -> Optional[str]:
    """Select the best loaded LM Studio model, honoring TTO_SKYDIVE_LMSTUDIO_MODEL."""
    env_model = (os.environ.get("TTO_SKYDIVE_LMSTUDIO_MODEL") or "").strip()
    if env_model:
        return env_model
    candidates = [str(m).strip() for m in (models or []) if isinstance(m, str) and str(m).strip()]
    if not candidates:
        return None
    ranked = sorted(
        enumerate(candidates),
        key=lambda item: (
            _model_penalty(item[1]),
            _priority_rank(item[1], _LMSTUDIO_TEXT_PRIORITY),
            item[0],
        ),
    )
    return ranked[0][1]


def _configured_cloud_providers() -> List[str]:
    """Return configured cloud provider names only (never key values)."""
    configured: List[str] = []
    if (os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or "").strip():
        configured.append("gemini")
    if (os.environ.get("TTO_GROQ_API_KEY") or os.environ.get("GROQ_API_KEY") or "").strip():
        configured.append("groq")
    openai_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    openai_base = (os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").strip().lower()
    if openai_key and not (
        openai_key.lower() in ("not-needed", "none", "dummy") and "api.openai.com" in openai_base
    ):
        configured.append("openai")
    if (os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN") or "").strip():
        configured.append("anthropic")
    return configured


def invalidate_local_model_cache() -> None:
    """Clear cached Ollama/LM Studio health and model listings."""
    with _CACHE_LOCK:
        _OLLAMA_TAGS_CACHE.clear()
        _LMSTUDIO_MODELS_CACHE.clear()


def _cached_loopback_get_json(
    cache: Dict[str, Dict[str, Any]],
    url: str,
    timeout_s: float,
    *,
    force_refresh: bool = False,
) -> Optional[Dict[str, Any]]:
    now = time.monotonic()
    fetcher = _http_get_json
    if not force_refresh:
        with _CACHE_LOCK:
            entry = cache.get(url)
            if (
                entry is not None
                and entry.get("fetcher") is fetcher
                and (now - float(entry.get("ts", 0.0))) < _MODEL_CACHE_TTL_S
            ):
                return entry.get("data")

    data = fetcher(url, timeout_s, no_proxy=True)
    with _CACHE_LOCK:
        cache[url] = {
            "ts": time.monotonic(),
            "data": data,
            "fetcher": fetcher,
        }
    return data


def _get_ollama_tags(
    base_url: str,
    timeout_s: float = 0.4,
    *,
    force_refresh: bool = False,
) -> Optional[Dict[str, Any]]:
    return _cached_loopback_get_json(
        _OLLAMA_TAGS_CACHE,
        f"{base_url}/api/tags",
        timeout_s,
        force_refresh=force_refresh,
    )


def _get_lmstudio_models_data(
    base_url: str,
    timeout_s: float = 0.4,
    *,
    force_refresh: bool = False,
) -> Optional[Dict[str, Any]]:
    return _cached_loopback_get_json(
        _LMSTUDIO_MODELS_CACHE,
        f"{base_url}/api/v0/models",
        timeout_s,
        force_refresh=force_refresh,
    )


def get_local_brain_status(force_refresh: bool = False) -> Dict[str, Any]:
    """Probe local Ollama & LM Studio servers (cached for 30s unless force_refresh=True)."""
    ollama_url = _ollama_base_url()
    ollama_running = False
    ollama_models: List[str] = []
    if _is_loopback_url(ollama_url):
        tags = _get_ollama_tags(ollama_url, 0.4, force_refresh=force_refresh)
        if tags is not None:
            ollama_running = True
            ollama_models = _extract_ollama_model_names(tags)

    lmstudio_url = _lmstudio_base_url()
    lmstudio_running = False
    lmstudio_models: List[str] = []
    if _is_loopback_url(lmstudio_url):
        lm_data = _get_lmstudio_models_data(lmstudio_url, 0.4, force_refresh=force_refresh)
        if lm_data is not None:
            lmstudio_running = True
            lmstudio_models = lmstudio_loaded_chat_models(lm_data)

    return {
        "ollama_running": ollama_running,
        "ollama_models": ollama_models,
        "selected_text_model": select_ollama_model(ollama_models, needs_vision=False) if ollama_running else None,
        "selected_vision_model": select_ollama_model(ollama_models, needs_vision=True) if ollama_running else None,
        "lmstudio_running": lmstudio_running,
        "lmstudio_models": lmstudio_models,
        "selected_lmstudio_model": select_lmstudio_model(lmstudio_models) if lmstudio_running else None,
        "allow_cloud_default": _allow_cloud_default(),
        "cloud_providers_configured": _configured_cloud_providers(),
    }


def _match_preferred_model(preferred: Optional[str], available: List[str]) -> Optional[str]:
    pref = (preferred or "").strip()
    if not pref or not available:
        return None
    for name in available:
        if name == pref:
            return name
    pref_lower = pref.lower()
    for name in available:
        if name.lower() == pref_lower:
            return name
    return None


def _has_rich_terminal_text(context: Dict[str, Any]) -> bool:
    """Return True if the active terminal already supplies crisp text lines (avoid slow vision model)."""
    compacted = _compact_context(sanitize_context_for_prompt(context), max_lines=10, max_line_chars=100, max_panes=4)
    focused = compacted.get("focused_terminal")
    if isinstance(focused, dict):
        lines = focused.get("lastLines")
        if isinstance(lines, list) and len([l for l in lines if str(l).strip()]) >= 2:
            return True
    return False


def _call_ollama_once(
    base_url: str,
    model_name: str,
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    thumb_b64: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    user_message: Dict[str, Any] = {
        "role": "user",
        "content": build_user_prompt(cleaned_transcript, context),
    }
    use_vision = bool(thumb_b64 and _is_vision_ollama_model(model_name))
    if use_vision and thumb_b64:
        user_message["images"] = [thumb_b64]

    payload = {
        "model": model_name,
        "format": "json",
        "stream": False,
        "think": False,
        "keep_alive": "60m",
        "options": {"temperature": 0.1, "num_predict": 768},
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            user_message,
        ],
    }
    ollama_timeout = max(timeout_s, 35.0) if use_vision else max(timeout_s, 25.0)
    data = _http_post_json(f"{base_url}/api/chat", payload, {}, ollama_timeout, no_proxy=True)
    if not data:
        # Older Ollama models may reject the `think` field — retry cleanly without it.
        payload.pop("think", None)
        data = _http_post_json(f"{base_url}/api/chat", payload, {}, ollama_timeout, no_proxy=True)
    if not data:
        return None
    message = data.get("message") if isinstance(data, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    return sanitize_brain_response(
        content,
        provider="ollama",
        model=model_name,
        raw_transcript=cleaned_transcript,
    )


def _try_ollama(
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    preferred_model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    base_url = _ollama_base_url()
    tags = _get_ollama_tags(base_url, 0.5)
    if tags is None:
        return None

    model_names = _extract_ollama_model_names(tags)
    _media_type, thumb_b64 = _extract_thumbnail(context)
    explicit_model = _match_preferred_model(preferred_model, model_names)
    text_model = explicit_model or select_ollama_model(model_names, needs_vision=False)

    # When we already have crisp terminal text lines from TTO, prefer the fast text model
    # over slow vision models unless the user explicitly selected a vision model.
    use_vision_first = bool(
        thumb_b64
        and (
            (explicit_model and _is_vision_ollama_model(explicit_model))
            or (not explicit_model and not _has_rich_terminal_text(context))
        )
    )
    if use_vision_first:
        vision_model = explicit_model or select_ollama_model(model_names, needs_vision=True)
        if vision_model:
            res = _call_ollama_once(
                base_url,
                vision_model,
                cleaned_transcript,
                context,
                timeout_s,
                thumb_b64=thumb_b64,
            )
            if res is not None:
                return res
            # Vision model timed out or returned unusable JSON — fall back to fast text model!
            if text_model and text_model != vision_model:
                return _call_ollama_once(
                    base_url,
                    text_model,
                    cleaned_transcript,
                    context,
                    timeout_s,
                    thumb_b64=None,
                )
            return None

    if not text_model:
        return None
    return _call_ollama_once(
        base_url,
        text_model,
        cleaned_transcript,
        context,
        timeout_s,
        thumb_b64=thumb_b64 if (thumb_b64 and _is_vision_ollama_model(text_model)) else None,
    )


def _try_lmstudio(
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    preferred_model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    base_url = _lmstudio_base_url()
    listed = _get_lmstudio_models_data(base_url, 0.4)
    if listed is None:
        return None

    models = lmstudio_loaded_chat_models(listed)
    model_name = _match_preferred_model(preferred_model, models) or select_lmstudio_model(models)
    if not model_name:
        return None

    user_text = build_user_prompt(cleaned_transcript, context)
    media_type, thumb_b64 = _extract_thumbnail(context)
    if thumb_b64 and _is_vision_lmstudio_model(model_name):
        user_content: Any = [
            {"type": "text", "text": user_text},
            {
                "type": "image_url",
                "image_url": {"url": f"data:{media_type or 'image/jpeg'};base64,{thumb_b64}"},
            },
        ]
    else:
        user_content = user_text

    payload = {
        "model": model_name,
        "temperature": 0.1,
        "max_tokens": 768,
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ],
    }
    data = _http_post_json(f"{base_url}/v1/chat/completions", payload, {}, timeout_s, no_proxy=True)
    if not data:
        return None
    choices = data.get("choices") if isinstance(data, dict) else None
    if not isinstance(choices, list) or not choices:
        return None
    first = choices[0]
    message = first.get("message") if isinstance(first, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    return sanitize_brain_response(
        content,
        provider="lmstudio",
        model=model_name,
        raw_transcript=cleaned_transcript,
    )


def _is_loopback_url(url: str) -> bool:
    lowered = (url or "").strip().lower()
    return (
        lowered.startswith("http://127.0.0.1")
        or lowered.startswith("http://localhost")
        or lowered.startswith("http://[::1]")
    )


def _try_openai(
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    preferred_model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    api_key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not api_key:
        return None
    base_url = (os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").strip().rstrip("/")
    if api_key.lower() in ("not-needed", "none", "dummy") and "api.openai.com" in base_url:
        return None
    model = (preferred_model or os.environ.get("TTO_SKYDIVE_OPENAI_MODEL") or "gpt-4o-mini").strip()
    user_text = build_user_prompt(cleaned_transcript, context)
    media_type, thumb_b64 = _extract_thumbnail(context)

    if thumb_b64:
        user_content: Any = [
            {"type": "text", "text": user_text},
            {
                "type": "image_url",
                "image_url": {"url": f"data:{media_type or 'image/jpeg'};base64,{thumb_b64}"},
            },
        ]
    else:
        user_content = user_text

    payload = {
        "model": model,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ],
    }
    endpoint = f"{base_url}/chat/completions"
    local = _is_loopback_url(endpoint)
    data = _http_post_json(
        endpoint,
        payload,
        {"Authorization": f"Bearer {api_key}"},
        min(timeout_s, 3.0) if local else timeout_s,
        no_proxy=local,
    )
    if not data:
        return None
    choices = data.get("choices") if isinstance(data, dict) else None
    if not isinstance(choices, list) or not choices:
        return None
    first = choices[0]
    message = first.get("message") if isinstance(first, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    return sanitize_brain_response(
        content,
        provider="openai",
        model=model,
        raw_transcript=cleaned_transcript,
    )


def _try_groq(
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    preferred_model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    api_key = (
        os.environ.get("TTO_GROQ_API_KEY") or os.environ.get("GROQ_API_KEY") or ""
    ).strip()
    if not api_key:
        return None
    model = (
        preferred_model
        or os.environ.get("TTO_SKYDIVE_GROQ_MODEL")
        or "llama-3.3-70b-versatile"
    ).strip()
    user_text = build_user_prompt(cleaned_transcript, context)
    payload = {
        "model": model,
        "temperature": 0.1,
        "max_tokens": 768,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_text},
        ],
    }
    data = _http_post_json(
        "https://api.groq.com/openai/v1/chat/completions",
        payload,
        {"Authorization": f"Bearer {api_key}"},
        timeout_s,
    )
    if not data:
        return None
    choices = data.get("choices") if isinstance(data, dict) else None
    if not isinstance(choices, list) or not choices:
        return None
    first = choices[0]
    message = first.get("message") if isinstance(first, dict) else None
    content = message.get("content") if isinstance(message, dict) else None
    return sanitize_brain_response(
        content,
        provider="groq",
        model=model,
        raw_transcript=cleaned_transcript,
    )


_DEFAULT_GEMINI_MODELS = (
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
    "gemini-2.5-pro",
)


def _try_gemini(
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    preferred_model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    api_key = (
        os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY") or ""
    ).strip()
    if not api_key:
        return None
    pref_model = (preferred_model or "").strip()
    env_model = (os.environ.get("TTO_SKYDIVE_GEMINI_MODEL") or "").strip()
    ordered: List[str] = []
    for candidate_model in (pref_model, env_model, *_DEFAULT_GEMINI_MODELS):
        if candidate_model and candidate_model not in ordered:
            ordered.append(candidate_model)
    user_text = build_user_prompt(cleaned_transcript, context)
    media_type, thumb_b64 = _extract_thumbnail(context)

    parts: List[Dict[str, Any]] = [{"text": user_text}]
    if thumb_b64:
        parts.append(
            {
                "inline_data": {
                    "mime_type": media_type or "image/jpeg",
                    "data": thumb_b64,
                }
            }
        )

    payload = {
        "system_instruction": {"parts": [{"text": _SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }
    per_model_timeout = min(timeout_s, 6.0)
    for model in ordered:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        data = _http_post_json(
            url,
            payload,
            {"x-goog-api-key": api_key},
            per_model_timeout,
        )
        if not data:
            continue
        resp_candidates = data.get("candidates") if isinstance(data, dict) else None
        if not isinstance(resp_candidates, list) or not resp_candidates:
            continue
        content_obj = resp_candidates[0].get("content") if isinstance(resp_candidates[0], dict) else None
        cand_parts = content_obj.get("parts") if isinstance(content_obj, dict) else None
        if not isinstance(cand_parts, list) or not cand_parts:
            continue
        text = cand_parts[0].get("text") if isinstance(cand_parts[0], dict) else None
        parsed = sanitize_brain_response(
            text,
            provider="gemini",
            model=model,
            raw_transcript=cleaned_transcript,
        )
        if parsed is not None:
            return parsed
    return None


def _try_anthropic(
    cleaned_transcript: str,
    context: Dict[str, Any],
    timeout_s: float,
    *,
    preferred_model: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    api_key = (
        os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN") or ""
    ).strip()
    if not api_key:
        return None
    base_url = (os.environ.get("ANTHROPIC_BASE_URL") or "https://api.anthropic.com").strip().rstrip("/")
    model = (
        preferred_model
        or os.environ.get("TTO_SKYDIVE_ANTHROPIC_MODEL")
        or os.environ.get("ANTHROPIC_SMALL_FAST_MODEL")
        or os.environ.get("ANTHROPIC_MODEL")
        or "claude-3-5-haiku-latest"
    ).strip()
    user_text = build_user_prompt(cleaned_transcript, context)
    media_type, thumb_b64 = _extract_thumbnail(context)

    content_blocks: List[Dict[str, Any]] = []
    if thumb_b64:
        content_blocks.append(
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": media_type or "image/jpeg",
                    "data": thumb_b64,
                },
            }
        )
    content_blocks.append({"type": "text", "text": user_text})

    payload = {
        "model": model,
        "max_tokens": 1024,
        "temperature": 0.1,
        "system": _SYSTEM_PROMPT,
        "messages": [{"role": "user", "content": content_blocks}],
    }
    endpoint = f"{base_url}/v1/messages"
    local = _is_loopback_url(endpoint)
    data = _http_post_json(
        endpoint,
        payload,
        {
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        },
        min(timeout_s, 3.0) if local else timeout_s,
        no_proxy=local,
    )
    if not data:
        return None
    blocks = data.get("content") if isinstance(data, dict) else None
    if not isinstance(blocks, list):
        return None
    text_parts = [
        b.get("text", "")
        for b in blocks
        if isinstance(b, dict) and b.get("type") == "text" and isinstance(b.get("text"), str)
    ]
    text = "\n".join(text_parts).strip()
    return sanitize_brain_response(
        text,
        provider="anthropic",
        model=model,
        raw_transcript=cleaned_transcript,
    )


def warmup_local_brain(
    *,
    preferred_model: Optional[str] = None,
    keep_alive: str = "60m",
    timeout_s: float = 45.0,
) -> Dict[str, Any]:
    """Pre-load the selected local Ollama Brain model into memory so first requests are fast."""
    base_url = _ollama_base_url()
    if not _is_loopback_url(base_url):
        return {"ok": False, "reason": "non_loopback_ollama_url"}
    tags = _get_ollama_tags(base_url, 0.5, force_refresh=True)
    if tags is None:
        return {"ok": False, "reason": "ollama_offline"}
    model_names = _extract_ollama_model_names(tags)
    model_name = (
        _match_preferred_model(preferred_model, model_names)
        or select_ollama_model(model_names, needs_vision=False)
    )
    if not model_name:
        return {"ok": False, "reason": "no_ollama_models"}
    payload = {
        "model": model_name,
        "stream": False,
        "think": False,
        "keep_alive": keep_alive,
        "options": {"num_predict": 1},
        "messages": [{"role": "user", "content": "ok"}],
    }
    data = _http_post_json(f"{base_url}/api/chat", payload, {}, timeout_s, no_proxy=True)
    if not data:
        payload.pop("think", None)
        data = _http_post_json(f"{base_url}/api/chat", payload, {}, timeout_s, no_proxy=True)
    return {
        "ok": bool(data),
        "provider": "ollama",
        "model": model_name,
        "keep_alive": keep_alive,
    }


def plan_with_brain(
    cleaned_transcript: str,
    context: Dict[str, Any],
    *,
    timeout_s: float = 20.0,
    allow_cloud: Optional[bool] = None,
    preferred_model: Optional[str] = None,
    preferred_runtime: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Plan a voice command using local providers first and optional cloud fallback.

    Returns ``{"source": "brain:<provider>", "model": ..., "thought": ..., "reply": ..., "steps": [...]}``
    or ``None`` if no provider is available or all fail cleanly.
    """
    transcript = (cleaned_transcript or "").strip()
    if not transcript:
        return None
    ctx = context if isinstance(context, dict) else {}
    use_cloud = _allow_cloud_default() if allow_cloud is None else bool(allow_cloud)
    runtime = (preferred_runtime or "").strip().lower()
    pref_model = (preferred_model or "").strip() or None

    local_runners = [_try_lmstudio, _try_ollama] if runtime == "lmstudio" else [_try_ollama, _try_lmstudio]
    cloud_map = {
        "gemini": _try_gemini,
        "groq": _try_groq,
        "openai": _try_openai,
        "anthropic": _try_anthropic,
    }
    cloud_order = ["gemini", "groq", "openai", "anthropic"]

    runners = []
    if use_cloud and runtime in cloud_map:
        runners.append(cloud_map[runtime])
        for name in cloud_order:
            if name != runtime:
                runners.append(cloud_map[name])
        runners.extend(local_runners)
    elif use_cloud and runtime == "cloud":
        for name in cloud_order:
            runners.append(cloud_map[name])
        runners.extend(local_runners)
    else:
        runners.extend(local_runners)
        if use_cloud:
            for name in cloud_order:
                runners.append(cloud_map[name])

    for runner in runners:
        try:
            if pref_model is not None:
                result = runner(transcript, ctx, timeout_s, preferred_model=pref_model)
            else:
                result = runner(transcript, ctx, timeout_s)
        except Exception:
            result = None
        if result is not None:
            return result
    return None
