"""Unified Skydive Intent Router & Planner.

Pipeline:
1. Strip wake phrase prefix (e.g. ``"Hey Task Orchestrator,"``, ``"Hey Skydive,"``).
2. Handle direct conversational / mic-check queries immediately.
3. Match against stored user/default voice Skills (exact, ``{slot}``, fuzzy).
4. Run zero-latency deterministic built-in intents, prioritizing live observed
   workspace/terminal human-use actions (``pane.observe``, ``pane.focus``,
   ``pane.editInput``, ``pane.sendCommand``) before generic compound routes.
   Screen/meta questions (e.g. ``"can you see my screen?"``) skip naive
   deterministic echoing and route to the Agent Brain or screen-aware fallback.
5. Query the Skydive Agent Brain (``brain.plan_with_brain``: local Ollama ->
   LM Studio first; optional Gemini, OpenAI, Anthropic when ``allow_cloud=True``)
   with vision support when enabled and reachable.
6. Smart offline fallback: answer screen/meta questions truthfully from live
   observed terminal lines (and type a real message if asked to write something),
   route imperative tasks into the active observed pane when live panes exist,
   or fall back to ``prime.orchestrate``.
7. Classify every shell command step via ``backend/remote/safety.py``'s
   ``classify_shell`` (``SAFE`` / ``DANGEROUS`` / ``BLOCKED``) and mark
   ``requires_approval: True`` for ``DANGEROUS`` or ``BLOCKED`` steps.
"""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from remote.safety import SafetyLevel, classify_shell
except ImportError:
    from backend.remote.safety import SafetyLevel, classify_shell  # type: ignore[no-redef]

from . import brain as brain_mod
from . import skills as skills_mod
from . import wakeword as wakeword_mod

_DEFAULT_WAKE_PREFIXES = (
    "hey task orchestrator",
    "ok task orchestrator",
    "okay task orchestrator",
    "hey skydive",
    "ok skydive",
    "hey freefall",
    "task orchestrator",
    "skydive",
    "freefall",
)

_KNOWN_CLIS = (
    "antigravity",
    "claude",
    "codex",
    "gemini",
    "opencode",
    "qwen",
    "cursor",
    "aider",
    "grok",
    "prime",
    "shell",
    "bash",
    "zsh",
    "terminal",
)

_AGENT_CLIS = frozenset({
    "antigravity",
    "claude",
    "codex",
    "gemini",
    "opencode",
    "qwen",
    "cursor",
    "aider",
    "grok",
    "prime",
})

_CLI_ALIASES: Dict[str, str] = {
    "antigravity cli": "antigravity",
    "claude code": "claude",
    "open code": "opencode",
    "qwen code": "qwen",
    "gemini cli": "gemini",
    "codex cli": "codex",
}

_GENERIC_TARGET_WORDS = frozenset({
    "terminal",
    "pane",
    "screen",
    "prompt",
    "input",
    "input box",
    "text box",
    "textbox",
    "box",
    "line",
    "command line",
    "command box",
    "it",
    "this",
    "that",
    "active terminal",
    "focused terminal",
    "current terminal",
})

_WORD_COUNTS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}

_CONVERSATION_RE = re.compile(
    r"^(?:"
    r"(?:can|do)\s+you\s+hear\s+me(?:\s+now)?"
    r"|are\s+you\s+(?:there|listening|ready|awake)"
    r"|you\s+there"
    r"|hello(?:\s+there)?"
    r"|hi(?:\s+there)?"
    r"|hey(?:\s+there)?"
    r"|testing(?:\s+testing)?"
    r"|test(?:\s+1\s*2\s*3|\s+one\s+two\s+three)?"
    r"|mic\s+check"
    r"|check\s+(?:the\s+)?mic"
    r"|is\s+this\s+thing\s+on"
    r"|good\s+(?:morning|afternoon|evening)"
    r")$",
    re.IGNORECASE,
)

_EXPLICIT_PRIME_RE = re.compile(
    r"\b(?:qwen\s+prime|ask\s+prime|use\s+prime|have\s+prime|prime\s+orchestrator|delegate\s+to\s+prime)\b",
    re.IGNORECASE,
)

_SCREEN_OR_META_QUESTION_RE = re.compile(
    r"(?:"
    r"\b(?:can|do)\s+you\s+(?:actually\s+)?(?:see|read|look\s+at|view)\s+(?:my|the)\s+screen\b"
    r"|\b(?:can|do)\s+you\s+(?:actually\s+)?(?:see|read)\s+(?:what(?:'s|\s+is)\s+on\s+)?(?:my|the)\s+(?:screen|terminal|pane)\b"
    r"|\bwhat(?:'s|\s+is|\s+do\s+you\s+see)\s+(?:on\s+(?:my|the)\s+screen|open|running)\b"
    r"|\bwhat\s+do\s+you\s+see\b"
    r"|\bdescribe\s+(?:my|the)\s+(?:screen|terminal|workspace)\b"
    r"|\bare\s+you\s+able\s+to\b"
    r")",
    re.IGNORECASE,
)

_WRITE_SOMETHING_RE = re.compile(
    r"\b(?:write|type|put)\s+something\b",
    re.IGNORECASE,
)

_DECORATION_LINE_RE = re.compile(r"^[\s─━═│┃┌┐└┘├┤┬┴┼╭╮╰╯\-_=*`~>›❯$#\.]+$")

_SUBMIT_SUFFIX_RE = re.compile(
    r",?\s+and\s+(?:press\s+enter|hit\s+enter|press\s+return|hit\s+return|submit|send(?:\s+it)?)$",
    re.IGNORECASE,
)

_ACTION_VERBS = (
    "open",
    "switch",
    "create",
    "new",
    "spawn",
    "add",
    "run",
    "execute",
    "exec",
    "show",
    "go to",
    "navigate",
    "stop",
    "kill",
    "cancel",
    "abort",
    "launch",
    "make",
    "toggle",
    "collapse",
    "expand",
    "hide",
    "close",
    "clear",
    "restart",
    "rename",
    "zoom",
    "unzoom",
    "set",
    "save",
    "search",
    "list",
    "merge",
    "delete",
    "remove",
    "drop",
    "dismiss",
    "mute",
    "unmute",
    "enable",
    "disable",
    "jump to",
)

_ACTION_VERB_LOOKAHEAD = r"(?:" + "|".join(re.escape(v) for v in _ACTION_VERBS) + r")\b"

_COMPOUND_SPLIT_RE = re.compile(
    r"(?:"
    r",?\s+and\s+then\s+"
    r"|,\s*then\s+"
    r"|\s+then\s+"
    r"|;\s*"
    r"|,\s+and\s+(?=" + _ACTION_VERB_LOOKAHEAD + r")"
    r"|,\s+(?=" + _ACTION_VERB_LOOKAHEAD + r")"
    r"|\s+and\s+(?=" + _ACTION_VERB_LOOKAHEAD + r")"
    r")",
    re.IGNORECASE,
)

_VIEW_ALIASES = {
    "workspace": "workspace",
    "home": "workspace",
    "grid": "grid",
    "terminals": "grid",
    "terminal grid": "grid",
    "desks": "desks",
    "worktrees": "desks",
    "git worktrees": "desks",
    "ide": "ide",
    "editor": "ide",
    "code editor": "ide",
    "dashboard": "dashboard",
    "overview": "dashboard",
    "agent": "agent",
    "prime studio": "agent",
    "prime": "agent",
    "studio": "agent",
    "settings": "settings",
    "preferences": "settings",
    "skydive": "settings",
    "voice": "settings",
    "kanban": "kanban",
    "board": "kanban",
    "kanban board": "kanban",
    "planner": "planner",
    "schedule": "planner",
    "cards": "cards",
    "task cards": "cards",
    "city": "city",
    "agent city": "city",
    "3d city": "city",
    "devices": "devices",
    "remote devices": "devices",
    "mobile": "devices",
    "colab": "colab",
    "collab": "colab",
    "collaboration": "colab",
}

_VIEW_PATTERN = "|".join(
    re.escape(k).replace(r"\ ", r"\s+")
    for k in sorted(_VIEW_ALIASES.keys(), key=len, reverse=True)
)

_STOP_RE = re.compile(
    r"^(?:(?:stop|cancel|abort|halt)\s+(?:everything|all|now)|kill\s+all|emergency\s+stop)$",
    re.IGNORECASE,
)
_VIEW_FROM_TO_RE = re.compile(
    r"^(?:switch|change|move|go)\s+(?:(?:the\s+)?(?:tab|view|page|screen|panel)\s+)?from\s+"
    r"(?:the\s+)?(?:" + _VIEW_PATTERN + r")\s+(?:tab|view|page|screen|panel\s+)?to\s+"
    r"(?:the\s+)?(" + _VIEW_PATTERN + r")(?:\s+(?:view|page|panel|tab|screen))?$",
    re.IGNORECASE,
)
_VIEW_RE = re.compile(
    r"^(?:open|show(?:\s+me)?|go\s+to|navigate\s+to|switch\s+to|take\s+me\s+to|flip\s+(?:over\s+)?to|bring\s+up)\s+(?:the\s+)?"
    r"(" + _VIEW_PATTERN + r")(?:\s+(?:view|page|panel|tab|screen))?$",
    re.IGNORECASE,
)

# Navigation & Chrome
_SIDEBAR_RE = re.compile(
    r"^(toggle|open|show|close|hide|collapse|expand)\s+(?:the\s+)?(?:left\s+)?sidebar$",
    re.IGNORECASE,
)
_RIGHT_RAIL_RE = re.compile(
    r"^(toggle|open|show|close|hide|collapse|expand)\s+(?:the\s+)?right\s+(?:rail|panel|sidebar)$",
    re.IGNORECASE,
)
_RIGHT_RAIL_TAB_RE = re.compile(
    r"^(?:show|open|switch\s+to|go\s+to)\s+(?:the\s+)?(inspector|agents)(?:\s+tab)?$",
    re.IGNORECASE,
)
_LAYOUT_PRESET_RE = re.compile(
    r"^(?:(?:set|switch|change)\s+(?:the\s+)?layout(?:\s+preset)?\s+(?:to\s+)?"
    r"(1\s*-?\s*up|2\s*-?\s*up|3\s*-?\s*up|4\s*-?\s*up|one|two|three|four)(?:\s+(?:up|panes?))?"
    r"|(1\s*-?\s*up|2\s*-?\s*up|3\s*-?\s*up|4\s*-?\s*up|one\s*-?\s*up|two\s*-?\s*up|three\s*-?\s*up|four\s*-?\s*up)\s+layout)$",
    re.IGNORECASE,
)
_NOTCH_MODE_RE = re.compile(
    r"^(toggle|cycle|hide|show|minimize|expand)\s+(?:the\s+)?notch$",
    re.IGNORECASE,
)
_COMMAND_PALETTE_RE = re.compile(
    r"^(?:open|show|toggle|launch)\s+(?:the\s+)?command\s+palette$",
    re.IGNORECASE,
)
_CLOSE_MODAL_RE = re.compile(
    r"^close\s+(?:the\s+)?(?:modal|dialog|popup|overlay)$",
    re.IGNORECASE,
)

# Workspace CRUD
_WORKSPACE_LIST_RE = re.compile(
    r"^(?:list|show)(?:\s+all)?\s+(?:the\s+)?workspaces$",
    re.IGNORECASE,
)
_WORKSPACE_RENAME_RE = re.compile(
    r"^rename\s+(?:this|the|current)\s+workspace(?:\s+(?:to|as))\s+(.+)$",
    re.IGNORECASE,
)
_WORKSPACE_CLOSE_RE = re.compile(
    r"^(?:close|delete|remove)\s+(?:this|the|current)\s+workspace$",
    re.IGNORECASE,
)
_WORKSPACE_TEMPLATE_RE = re.compile(
    r"^set\s+(?:the\s+)?workspace\s+template(?:\s+to)?\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|[a-z0-9_-]+)$",
    re.IGNORECASE,
)

# Terminal / Pane ops
_PANE_CLEAR_RE = re.compile(
    r"^clear\s+(?:the\s+|this\s+)?(?:terminal|pane|screen)$",
    re.IGNORECASE,
)
_PANE_RESTART_RE = re.compile(
    r"^restart\s+(?:the\s+|this\s+)?(?:terminal|pane)$",
    re.IGNORECASE,
)
_PANE_RENAME_RE = re.compile(
    r"^rename\s+(?:the\s+|this\s+|current\s+)?(?:terminal|pane)(?:\s+(?:to|as))\s+(.+)$",
    re.IGNORECASE,
)
_PANE_ZOOM_RE = re.compile(
    r"^(?:(unzoom|zoom\s+out)(?:\s+(?:the\s+)?(?:pane|terminal))?|(zoom\s+in|zoom(?:\s+(?:the\s+)?(?:pane|terminal))?)|(toggle\s+zoom))$",
    re.IGNORECASE,
)
_PANE_CLOSE_RE = re.compile(
    r"^close\s+(?:(?:this|the|current)\s+)?(?:terminal|pane)$",
    re.IGNORECASE,
)

# Desks (Git Worktrees)
_DESK_LIST_RE = re.compile(
    r"^list(?:\s+all)?\s+(?:the\s+)?(?:desks|worktrees)$",
    re.IGNORECASE,
)
_DESK_DIFF_RE = re.compile(
    r"^(?:show\s+(?:the\s+)?(?:desk|worktree)\s+diff|diff\s+(?:the\s+)?(?:desk|worktree)(?:\s+(.+))?|(?:desk|worktree)\s+diff(?:\s+(.+))?)$",
    re.IGNORECASE,
)
_DESK_MERGE_RE = re.compile(
    r"^merge\s+(?:the\s+)?(?:desk|worktree)\s+(.+)$",
    re.IGNORECASE,
)
_DESK_REMOVE_RE = re.compile(
    r"^(?:remove|delete)\s+(?:the\s+)?(?:desk|worktree)\s+(.+)$",
    re.IGNORECASE,
)

# IDE & File ops
_IDE_OPEN_FILE_RE = re.compile(
    r"^open\s+(?:the\s+)?file\s+(.+)$",
    re.IGNORECASE,
)
_IDE_SAVE_FILE_RE = re.compile(
    r"^save\s+(?:the\s+|this\s+|current\s+)?file$",
    re.IGNORECASE,
)
_IDE_CLOSE_FILE_RE = re.compile(
    r"^close\s+(?:the\s+|this\s+|current\s+)?file$",
    re.IGNORECASE,
)
_IDE_SEARCH_FILES_RE = re.compile(
    r"^search\s+files(?:\s+for)?\s+(.+)$",
    re.IGNORECASE,
)
_IDE_CREATE_FILE_RE = re.compile(
    r"^(?:create|new|make)\s+(?:a\s+)?file\s+(.+)$",
    re.IGNORECASE,
)
_IDE_RENAME_FILE_RE = re.compile(
    r"^rename\s+(?:the\s+)?file\s+(.+?)\s+to\s+(.+)$",
    re.IGNORECASE,
)
_IDE_DELETE_FILE_RE = re.compile(
    r"^(?:delete|remove)\s+(?:the\s+)?file\s+(.+)$",
    re.IGNORECASE,
)
_IDE_DROP_FILE_RE = re.compile(
    r"^(?:drop|send)\s+(?:the\s+)?file\s+(.+?)\s+(?:to|into)\s+(?:the\s+)?(.+)$",
    re.IGNORECASE,
)

# Blocker Triage / Notifications / Theme / Settings / Collab
_BLOCKER_NEXT_RE = re.compile(
    r"^(?:jump\s+to|go\s+to|show|open)\s+(?:the\s+)?(?:next\s+)?blocker$|^next\s+blocker$",
    re.IGNORECASE,
)
_NOTIF_DISMISS_RE = re.compile(
    r"^(?:dismiss|clear)(?:\s+all)?\s+(?:the\s+)?notifications$",
    re.IGNORECASE,
)
_NOTIF_MUTE_RE = re.compile(
    r"^(mute|unmute)\s+(?:the\s+)?notifications$",
    re.IGNORECASE,
)
_NOTIF_LIST_RE = re.compile(
    r"^(?:show|list|open)(?:\s+all)?\s+(?:the\s+)?notifications$",
    re.IGNORECASE,
)
_THEME_SET_RE = re.compile(
    r"^(?:(?:switch|set|change)\s+(?:the\s+)?theme\s+(?:to\s+)?(.+)|(dark|light)\s+mode|(obsidian)\s+theme)$",
    re.IGNORECASE,
)
_SETTINGS_TAB_RE = re.compile(
    r"^(?:open|go\s+to|show|switch\s+to)\s+(?:the\s+)?(appearance|network|system|ai|account|plans|voice|skydive|security|general)\s+settings$",
    re.IGNORECASE,
)
_COLLAB_LAN_RE = re.compile(
    r"^(toggle|enable|disable|turn\s+on|turn\s+off)\s+lan(?:\s+collab(?:oration)?)?$",
    re.IGNORECASE,
)

_DANGEROUS_ACTIONS = frozenset({
    "workspace.close",
    "desk.merge",
    "desk.remove",
    "ide.deleteFile",
})
_DESK_CREATE_RE = re.compile(
    r"^(?:create|new|make)\s+(?:an?\s+)?(?:isolated\s+)?(?:desk|worktree)(?:\s+(?:for|on|named))?\s+(.+)$",
    re.IGNORECASE,
)
_WORKSPACE_CREATE_RE_1 = re.compile(
    r"^(?:create|new|make)\s+(?:a\s+)?workspace(?:\s+(?:named|called))?\s+(.+)$",
    re.IGNORECASE,
)
_WORKSPACE_CREATE_RE_2 = re.compile(
    r"^(?:create|new|make)\s+(.+?)\s+workspace$",
    re.IGNORECASE,
)
_WORKSPACE_SWITCH_RE_1 = re.compile(
    r"^(?:open|switch(?:\s+to)?|go\s+to|load|focus)\s+(?:the\s+)?workspace(?:\s+(?:to|named|called))?\s+(.+)$",
    re.IGNORECASE,
)
_WORKSPACE_SWITCH_RE_2 = re.compile(
    r"^(?:open|switch\s+to|go\s+to|load|focus)\s+(?:the\s+)?(.+?)\s+workspace$",
    re.IGNORECASE,
)
_WORKSPACE_SWITCH_RE_3 = re.compile(
    r"^switch\s+to\s+(.+)$",
    re.IGNORECASE,
)
_PANE_ADD_RE = re.compile(
    r"^(?:open|new|spawn|add|create|launch)\s+(?:(?:a|an)\s+)?(?:new\s+)?(?:terminal|pane|shell)"
    r"(?:\s+(?:pane|window|tab))?(?:\s+(?:named|called)\s+(.+))?$",
    re.IGNORECASE,
)
_RUN_CMD_RE = re.compile(
    r"^(?:run|execute|exec)(?:\s+command)?\s+(.+)$",
    re.IGNORECASE,
)

# Observe / Read terminal
_OBSERVE_GENERIC_RE = re.compile(
    r"^(?:"
    r"(?:observe|read|check|inspect|watch|look\s+at|show(?:\s+me)?)\s+(?:the\s+)?(?:terminal|screen|output|pane|active\s+terminal|focused\s+terminal)"
    r"|what(?:'s|\s+is)\s+on\s+(?:the\s+)?screen"
    r"|what(?:'s|\s+is)\s+in\s+(?:the\s+)?(?:terminal|pane)"
    r"|what\s+did\s+(?:it|the\s+terminal)\s+say"
    r")$",
    re.IGNORECASE,
)
_OBSERVE_TARGET_RE = re.compile(
    r"^(?:observe|read|check|inspect|watch|look\s+at)\s+(?:the\s+)?(.+?)"
    r"(?:\s+(output|terminal|pane|screen|response))?$",
    re.IGNORECASE,
)
_OBSERVE_ASK_RE = re.compile(
    r"^(?:what(?:\s+is|'s)|what\s+did)\s+(?:the\s+)?(.+?)\s+(?:saying|doing|outputting|showing|say|output|show)$",
    re.IGNORECASE,
)

# Focus / Click CLI text box
_FOCUS_GENERIC_RE = re.compile(
    r"^(?:click|focus|select|tap)(?:\s+(?:on|in|into))?\s+(?:the\s+)?"
    r"(?:text\s*box|input(?:\s+box)?|prompt(?:\s+box)?|command\s+(?:line|box)|terminal|pane|box)$",
    re.IGNORECASE,
)
_FOCUS_TARGET_RE = re.compile(
    r"^(?:click|focus|select|tap)(?:\s+(?:on|in|into))?\s+(?:the\s+)?(.+?)"
    r"(?:\s+(text\s*box|input(?:\s+box)?|prompt(?:\s+box)?|terminal|pane|box))?$",
    re.IGNORECASE,
)

# Human editing / deletion in CLI input
_EDIT_CLEAR_RE = re.compile(
    r"^(?:"
    r"(?:clear|empty|wipe)\s+(?:the\s+)?(?:prompt|input|text\s*box|line|box|command)"
    r"|(?:delete|erase|clear)\s+(?:everything|all|the\s+input|the\s+prompt|the\s+text|the\s+line|it\s+all)"
    r")$",
    re.IGNORECASE,
)
_EDIT_DELETE_WORD_RE = re.compile(
    r"^(?:delete|remove|erase)\s+(?:the\s+)?(?:(?:last\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+words?|last\s+word|word)$",
    re.IGNORECASE,
)
_EDIT_BACKSPACE_RE = re.compile(
    r"^(?:(?:press\s+|hit\s+)?backspace(?:\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+times?)?)?|(?:delete|remove|erase)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:chars?|characters?|letters?))$",
    re.IGNORECASE,
)
_EDIT_REPLACE_RE = re.compile(
    r"^(?:replace\s+(?:it|that|the\s+prompt|the\s+input|the\s+text\s*box|the\s+line)\s+with|clear\s+(?:and|then)\s+type)\s+(.+)$",
    re.IGNORECASE,
)
_EDIT_ENTER_RE = re.compile(
    r"^(?:(?:press|hit)\s+(?:enter|return)|submit(?:\s+(?:it|that|the\s+prompt|the\s+command))?|send\s+it)$",
    re.IGNORECASE,
)
_EDIT_ESCAPE_RE = re.compile(
    r"^(?:(?:press|hit)\s+(?:escape|esc)|escape)$",
    re.IGNORECASE,
)
_EDIT_INTERRUPT_RE = re.compile(
    r"^(?:control\s*[- ]?c|ctrl\s*[- ]?c|interrupt(?:\s+(?:it|command|process|terminal))?|cancel\s+command)$",
    re.IGNORECASE,
)
_EDIT_ARROW_UP_RE = re.compile(
    r"^(?:(?:press\s+)?up\s+arrow|press\s+up|previous\s+command)$",
    re.IGNORECASE,
)
_EDIT_ARROW_DOWN_RE = re.compile(
    r"^(?:(?:press\s+)?down\s+arrow|press\s+down|next\s+command)$",
    re.IGNORECASE,
)
_EDIT_TAB_RE = re.compile(
    r"^(?:(?:press|hit)\s+tab|autocomplete)$",
    re.IGNORECASE,
)

# Type without submitting (unless ending with "and press enter" / "and submit" / "and send")
_TYPE_LEADING_TARGET_RE = re.compile(
    r"^(?:in|into|on)\s+(?:the\s+)?(.+?)\s*,?\s+(?:type|write|draft)\s+(.+)$",
    re.IGNORECASE,
)
_TYPE_TRAILING_TARGET_RE = re.compile(
    r"^(?:type|write|draft)\s+(.+?)\s+(?:in|into|on)\s+(?:the\s+)?(.+?)$",
    re.IGNORECASE,
)
_TYPE_PLAIN_RE = re.compile(
    r"^(?:type|write|draft)\s+(.+)$",
    re.IGNORECASE,
)

# Target open CLI ("tell/ask/send to/in <cli> ...")
_TARGET_CLI_LEAD_RE = re.compile(
    r"^(tell|ask|send\s+to|instruct|in)\s+(?:the\s+)?(.+)$",
    re.IGNORECASE,
)

_SHELL_ACTIONS = frozenset({"pane.sendCommand", "shell.exec", "terminal.send"})


def strip_wake_phrase(transcript: str, extra_phrase: Optional[str] = None) -> str:
    """Remove leading wake-word phrase and trailing punctuation/whitespace."""
    text = (transcript or "").strip()
    if not text:
        return ""

    prefixes = list(_DEFAULT_WAKE_PREFIXES)
    if extra_phrase and extra_phrase.strip():
        custom = extra_phrase.strip().lower()
        if custom not in prefixes:
            prefixes.insert(0, custom)
    else:
        try:
            configured = (wakeword_mod.get_wake_status().get("phrase") or "").strip().lower()
            if configured and configured not in prefixes:
                prefixes.insert(0, configured)
        except Exception:
            pass

    prefixes.sort(key=len, reverse=True)
    lowered = text.lower()
    for prefix in prefixes:
        if lowered.startswith(prefix):
            rest = text[len(prefix) :]
            if not rest or rest[0] in " ,:;-!.?\t":
                return rest.lstrip(" ,:;-!.?\t").strip()
    return text


def _extract_panes(context: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = context.get("panes")
    if not isinstance(raw, list):
        return []
    return [p for p in raw if isinstance(p, dict)]


def _normalize_hint(hint: str) -> str:
    cleaned = re.sub(r"\s+", " ", (hint or "").strip().lower().strip("\"'.,!?"))
    cleaned = re.sub(r"^the\s+", "", cleaned)
    return _CLI_ALIASES.get(cleaned, cleaned)


def _pane_id(pane: Dict[str, Any]) -> str:
    return str(pane.get("paneId") or pane.get("pane_id") or "").strip()


def _pane_label(pane: Dict[str, Any]) -> str:
    return str(pane.get("label") or pane.get("cli") or "").strip()


def _pane_ref(pane: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    if not pane:
        return {}
    ref: Dict[str, Any] = {}
    pid = _pane_id(pane)
    label = _pane_label(pane)
    if pid:
        ref["paneId"] = pid
    if label:
        ref["label"] = label
    return ref


def _pane_display(pane: Optional[Dict[str, Any]], fallback: str = "terminal") -> str:
    if not pane:
        return fallback
    return str(pane.get("label") or pane.get("cli") or _pane_id(pane) or fallback)


def _find_pane(hint: Optional[str], panes: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not hint or not panes:
        return None
    norm = _normalize_hint(hint)
    if not norm:
        return None

    # Exact match on paneId, cli, or label
    for pane in panes:
        pid = _pane_id(pane).lower()
        cli = _normalize_hint(str(pane.get("cli") or ""))
        label = _normalize_hint(str(pane.get("label") or ""))
        if norm in (pid, cli, label) and norm:
            return pane

    # Substring match (e.g. "claude" matching "Claude #1" or "claude-code")
    for pane in panes:
        pid = _pane_id(pane).lower()
        cli = _normalize_hint(str(pane.get("cli") or ""))
        label = _normalize_hint(str(pane.get("label") or ""))
        if (cli and (norm in cli or cli in norm)) or (label and (norm in label or label in norm)) or (pid and norm in pid):
            return pane
    return None


def _default_pane(context: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    panes = _extract_panes(context)
    focused = context.get("focused_terminal") or context.get("focusedTerminal")
    if isinstance(focused, dict):
        pid = _pane_id(focused)
        if pid:
            matched = _find_pane(pid, panes)
            if matched is not None:
                return matched
        return focused
    if isinstance(focused, str) and focused.strip():
        matched = _find_pane(focused, panes)
        if matched is not None:
            return matched

    for pane in panes:
        category = str(pane.get("category") or "").strip().lower()
        cli = _normalize_hint(str(pane.get("cli") or ""))
        if category == "agent" or cli in _AGENT_CLIS:
            return pane
    return panes[0] if panes else None


def _has_live_panes(context: Dict[str, Any]) -> bool:
    return bool(_extract_panes(context)) or bool(
        context.get("focused_terminal") or context.get("focusedTerminal")
    )


def _is_known_or_live_target(hint: str, panes: List[Dict[str, Any]]) -> bool:
    norm = _normalize_hint(hint)
    if not norm:
        return False
    if norm in _KNOWN_CLIS or norm in _CLI_ALIASES:
        return True
    return _find_pane(norm, panes) is not None


def _resolve_target_pane(hint: Optional[str], context: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    panes = _extract_panes(context)
    if hint:
        norm = _normalize_hint(hint)
        if norm in _GENERIC_TARGET_WORDS:
            return _default_pane(context)
        found = _find_pane(norm, panes)
        if found is not None:
            return found
        focused = context.get("focused_terminal") or context.get("focusedTerminal")
        if isinstance(focused, dict):
            f_match = _find_pane(norm, [focused])
            if f_match is not None:
                return f_match
        if norm in _KNOWN_CLIS:
            return {"cli": norm, "label": hint.strip()}
        return None
    return _default_pane(context)


def _candidate_target_names(panes: List[Dict[str, Any]]) -> List[str]:
    names: List[str] = list(_KNOWN_CLIS) + list(_CLI_ALIASES.keys())
    for pane in panes:
        for field in ("label", "cli", "paneId", "pane_id"):
            val = str(pane.get(field) or "").strip()
            if val:
                names.append(val)
    # Deduplicate case-insensitively, longest first
    seen = set()
    unique: List[str] = []
    for n in sorted(names, key=len, reverse=True):
        key = n.lower()
        if key not in seen:
            seen.add(key)
            unique.append(n)
    return unique


def _parse_count(token: Optional[str], default: int = 1) -> int:
    if not token:
        return default
    t = token.strip().lower()
    if t.isdigit():
        return max(1, min(100, int(t)))
    return _WORD_COUNTS.get(t, default)


def _strip_optional_pane_target(
    text: str,
    context: Dict[str, Any],
) -> Tuple[str, Optional[Dict[str, Any]]]:
    """Extract an optional leading/trailing 'in/into/on <cli>' target if it matches a CLI or live pane."""
    panes = _extract_panes(context)
    # Leading: "in claude, clear the prompt"
    m_lead = re.match(r"^(?:in|into|on)\s+(?:the\s+)?([^,]+?)\s*,\s*(.+)$", text, re.IGNORECASE)
    if m_lead and _is_known_or_live_target(m_lead.group(1), panes):
        return m_lead.group(2).strip(), _resolve_target_pane(m_lead.group(1), context)

    # Trailing: "clear the prompt in claude"
    m_trail = re.match(r"^(.+?)\s+(?:in|into|on)\s+(?:the\s+)?([^,]+?)$", text, re.IGNORECASE)
    if m_trail and _is_known_or_live_target(m_trail.group(2), panes):
        return m_trail.group(1).strip(), _resolve_target_pane(m_trail.group(2), context)

    return text, None


def _split_submit_suffix(content: str) -> Tuple[str, bool]:
    m = _SUBMIT_SUFFIX_RE.search(content)
    if m:
        return content[: m.start()].strip().rstrip(",").strip(), True
    return content.strip(), False


def _classify_step(step: Dict[str, Any]) -> Dict[str, Any]:
    """Attach safety level and approval requirements to a single plan step."""
    out = dict(step)
    args = dict(out.get("args") or {})
    out["args"] = args
    action = str(out.get("action") or "")

    if action in _DANGEROUS_ACTIONS:
        out["safety"] = SafetyLevel.DANGEROUS.name
        out["requires_approval"] = True
        return out

    cmd = str(args.get("command") or args.get("text") or "").strip()
    if cmd and (action in _SHELL_ACTIONS or action in ("pane.add", "pane.editInput")):
        level = classify_shell(cmd)
        out["safety"] = level.name
        out["requires_approval"] = level in (SafetyLevel.DANGEROUS, SafetyLevel.BLOCKED)
        if level == SafetyLevel.BLOCKED:
            out["blocked"] = True
    else:
        out.setdefault("safety", SafetyLevel.SAFE.name)
        out.setdefault("requires_approval", False)
    return out


def _annotate_steps(steps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [_classify_step(s) for s in steps]


def _is_conversational(cleaned: str) -> bool:
    text = cleaned.strip().strip(".,!?").strip()
    return bool(text and _CONVERSATION_RE.match(text))


def _is_screen_or_meta_question(cleaned: str) -> bool:
    text = (cleaned or "").strip()
    if not text:
        return False
    return bool(_SCREEN_OR_META_QUESTION_RE.search(text))


def _extract_last_lines(pane: Optional[Dict[str, Any]], max_lines: int = 4) -> List[str]:
    if not isinstance(pane, dict):
        return []
    raw = pane.get("lastLines")
    if raw is None:
        raw = pane.get("last_lines")
    if isinstance(raw, str):
        lines = raw.splitlines()
    elif isinstance(raw, list):
        lines = [str(item) for item in raw if item is not None]
    else:
        return []

    meaningful: List[str] = []
    for line in lines:
        cleaned = re.sub(r"\s+", " ", line).strip()
        if not cleaned or _DECORATION_LINE_RE.match(cleaned):
            continue
        if len(cleaned) > 120:
            cleaned = cleaned[:117].rstrip() + "..."
        meaningful.append(cleaned)
    return meaningful[-max_lines:]


def _summarize_observed_screen(context: Dict[str, Any]) -> str:
    """Summarize the observed screen/terminal honestly from live context."""
    active_app = str(
        context.get("active_app") or context.get("activeApp") or ""
    ).strip()
    focused = context.get("focused_terminal") or context.get("focusedTerminal")
    target = focused if isinstance(focused, dict) else _default_pane(context)
    panes = _extract_panes(context)

    if isinstance(target, dict):
        display = _pane_display(target, "terminal")
        cli = str(target.get("cli") or "").strip()
        cli_part = f" ({cli})" if cli and cli.lower() not in display.lower() else ""
        app_part = (
            f" in {active_app}"
            if active_app and active_app.lower() not in display.lower() and active_app.lower() not in cli.lower()
            else ""
        )
        lines = _extract_last_lines(target, max_lines=3)
        if not lines and isinstance(focused, dict):
            # Fallback to matching pane in context["panes"] if focused_terminal lacked lastLines
            fid = _pane_id(focused)
            if fid:
                matched = _find_pane(fid, panes)
                lines = _extract_last_lines(matched, max_lines=3)

        if lines:
            snippet = " | ".join(lines)
            return f"Yes, I can see your screen. Active terminal is {display}{cli_part}{app_part}, showing: {snippet}."
        return f"Yes, I can see your active terminal {display}{cli_part}{app_part}, with no recent output lines captured yet."

    if panes:
        labels = ", ".join(_pane_display(p, "terminal") for p in panes[:4])
        extra = f" (+{len(panes) - 4} more)" if len(panes) > 4 else ""
        app_part = f" inside {active_app}" if active_app else ""
        return f"Yes, I can see {len(panes)} open terminal pane(s){app_part}: {labels}{extra}."

    if active_app:
        return f"Yes, I can see {active_app} is active, though no terminal pane output is captured yet."

    return "I don't see an active terminal pane or screen output captured in the current context yet."


def _parse_human_cli_intent(
    cleaned: str,
    context: Dict[str, Any],
) -> Optional[List[Dict[str, Any]]]:
    """Parse observed-workspace / human-in-terminal voice intents."""
    raw = cleaned.strip()
    text = raw.strip(".,!?").strip()
    if not text:
        return None
    panes = _extract_panes(context)

    # 1. Observe / Read terminal
    if _OBSERVE_GENERIC_RE.match(text):
        target = _default_pane(context)
        args = {**_pane_ref(target), "lines": 30}
        return [
            {
                "action": "pane.observe",
                "args": args,
                "label": f"Observe {_pane_display(target, 'terminal')}",
            }
        ]

    m = _OBSERVE_ASK_RE.match(text)
    if m and _is_known_or_live_target(m.group(1), panes):
        target = _resolve_target_pane(m.group(1), context)
        args = {**_pane_ref(target), "lines": 30}
        return [
            {
                "action": "pane.observe",
                "args": args,
                "label": f"Observe {_pane_display(target, 'terminal')}",
            }
        ]

    m = _OBSERVE_TARGET_RE.match(text)
    if m:
        hint, explicit_kind = m.group(1).strip(), (m.group(2) or "").strip()
        if explicit_kind or _is_known_or_live_target(hint, panes):
            target = _resolve_target_pane(hint, context)
            if target is not None or explicit_kind:
                args = {**_pane_ref(target), "lines": 30}
                return [
                    {
                        "action": "pane.observe",
                        "args": args,
                        "label": f"Observe {_pane_display(target, hint)}",
                    }
                ]

    # 2. Focus / Click CLI text box (skip workspace switches)
    if "workspace" not in text.lower():
        if _FOCUS_GENERIC_RE.match(text):
            target = _default_pane(context)
            return [
                {
                    "action": "pane.focus",
                    "args": _pane_ref(target),
                    "label": f"Focus {_pane_display(target, 'terminal')}",
                }
            ]

        m = _FOCUS_TARGET_RE.match(text)
        if m:
            hint, explicit_kind = m.group(1).strip(), (m.group(2) or "").strip()
            if explicit_kind or _is_known_or_live_target(hint, panes):
                target = _resolve_target_pane(hint, context)
                if target is not None or explicit_kind:
                    return [
                        {
                            "action": "pane.focus",
                            "args": _pane_ref(target),
                            "label": f"Focus {_pane_display(target, hint)}",
                        }
                    ]

    # 3. Human Editing / Deletion in CLI Input
    edit_body, explicit_target = _strip_optional_pane_target(text, context)
    edit_target = explicit_target if explicit_target is not None else _default_pane(context)

    if _EDIT_CLEAR_RE.match(edit_body):
        return [
            {
                "action": "pane.editInput",
                "args": {**_pane_ref(edit_target), "operation": "clear"},
                "label": f"Clear prompt in {_pane_display(edit_target, 'terminal')}",
            }
        ]

    m = _EDIT_DELETE_WORD_RE.match(edit_body)
    if m:
        count = _parse_count(m.group(1), 1)
        args = {**_pane_ref(edit_target), "operation": "delete_word"}
        if m.group(1):
            args["count"] = count
        return [
            {
                "action": "pane.editInput",
                "args": args,
                "label": f"Delete last word{' x' + str(count) if count > 1 else ''} in {_pane_display(edit_target, 'terminal')}",
            }
        ]

    m = _EDIT_BACKSPACE_RE.match(edit_body)
    if m:
        count = _parse_count(m.group(1) or m.group(2), 1)
        return [
            {
                "action": "pane.editInput",
                "args": {**_pane_ref(edit_target), "operation": "backspace", "count": count},
                "label": f"Backspace {count}x in {_pane_display(edit_target, 'terminal')}",
            }
        ]

    m = _EDIT_REPLACE_RE.match(edit_body)
    if m:
        new_text, submit = _split_submit_suffix(m.group(1))
        if new_text:
            return [
                {
                    "action": "pane.editInput",
                    "args": {
                        **_pane_ref(edit_target),
                        "operation": "replace",
                        "text": new_text,
                        "submit": submit,
                    },
                    "label": f"Replace input in {_pane_display(edit_target, 'terminal')} with `{new_text[:60]}`",
                }
            ]

    for rx, op, label_prefix in (
        (_EDIT_ENTER_RE, "enter", "Press Enter"),
        (_EDIT_ESCAPE_RE, "escape", "Press Escape"),
        (_EDIT_INTERRUPT_RE, "interrupt", "Interrupt (Ctrl+C)"),
        (_EDIT_ARROW_UP_RE, "arrow_up", "Press Up Arrow"),
        (_EDIT_ARROW_DOWN_RE, "arrow_down", "Press Down Arrow"),
        (_EDIT_TAB_RE, "tab", "Press Tab"),
    ):
        if rx.match(edit_body):
            return [
                {
                    "action": "pane.editInput",
                    "args": {**_pane_ref(edit_target), "operation": op},
                    "label": f"{label_prefix} in {_pane_display(edit_target, 'terminal')}",
                }
            ]

    # 4. Type WITHOUT submitting (unless ending with "and press enter" / "and submit" / "and send")
    m = _TYPE_LEADING_TARGET_RE.match(text)
    if m and _is_known_or_live_target(m.group(1), panes):
        target = _resolve_target_pane(m.group(1), context)
        content, submit = _split_submit_suffix(m.group(2))
        if content:
            return [
                {
                    "action": "pane.sendCommand",
                    "args": {**_pane_ref(target), "command": content, "submit": submit},
                    "label": f"{'Send' if submit else 'Type'} `{content[:60]}` in {_pane_display(target, 'terminal')}",
                }
            ]

    m = _TYPE_TRAILING_TARGET_RE.match(text)
    if m and _is_known_or_live_target(m.group(2), panes):
        target = _resolve_target_pane(m.group(2), context)
        content, submit = _split_submit_suffix(m.group(1))
        if content:
            return [
                {
                    "action": "pane.sendCommand",
                    "args": {**_pane_ref(target), "command": content, "submit": submit},
                    "label": f"{'Send' if submit else 'Type'} `{content[:60]}` in {_pane_display(target, 'terminal')}",
                }
            ]

    m = _TYPE_PLAIN_RE.match(text)
    if m:
        content, submit = _split_submit_suffix(m.group(1))
        if content:
            target = _default_pane(context)
            return [
                {
                    "action": "pane.sendCommand",
                    "args": {**_pane_ref(target), "command": content, "submit": submit},
                    "label": f"{'Send' if submit else 'Type'} `{content[:60]}`"
                    + (f" in {_pane_display(target)}" if target else ""),
                }
            ]

    # 5. Target open CLI ("tell/ask/send to/in <cli> ...") -> focus + sendCommand(submit=True)
    m = _TARGET_CLI_LEAD_RE.match(raw.rstrip(".").strip())
    if m:
        verb = m.group(1).strip().lower()
        rest = m.group(2).strip()
        rest_lower = rest.lower()
        for cand in _candidate_target_names(panes):
            cand_lower = cand.lower()
            if not rest_lower.startswith(cand_lower):
                continue
            after = rest[len(cand) :]
            if not after or after[0] not in " ,:;-":
                continue
            if verb == "in":
                # Require comma/colon or explicit action text after target
                prompt_text = after.lstrip(" ,:;-").strip()
            else:
                sep_match = re.match(r"^(?:,?\s+to\b|\s*[:,-]\s*|\s+)(.+)$", after, re.IGNORECASE)
                prompt_text = sep_match.group(1).strip() if sep_match else ""
            if not prompt_text:
                continue
            target = _resolve_target_pane(cand, context)
            display = _pane_display(target, cand)
            ref = _pane_ref(target)
            return [
                {
                    "action": "pane.focus",
                    "args": dict(ref),
                    "label": f"Focus {display}",
                },
                {
                    "action": "pane.sendCommand",
                    "args": {**ref, "command": prompt_text, "submit": True},
                    "label": f"Send to {display}: {prompt_text[:60]}",
                },
            ]

    return None


def _normalize_layout_preset(raw: str) -> str:
    cleaned = re.sub(r"[\s-]+", "", (raw or "").strip().lower())
    mapping = {
        "1up": "1up",
        "one": "1up",
        "2up": "2up",
        "two": "2up",
        "3up": "3up",
        "three": "3up",
        "4up": "4up",
        "four": "4up",
    }
    return mapping.get(cleaned, cleaned)


def _parse_platform_intent(
    clause: str,
    context: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """Fast deterministic parser for all TTO Platform Operator actions."""
    ctx = context or {}
    text = clause.strip().strip(".,!?").strip()
    if not text:
        return None

    # View switching: "switch the tab from workspace to grid" / "switch from X to Y"
    m = _VIEW_FROM_TO_RE.match(text)
    if m:
        raw_view = re.sub(r"\s+", " ", m.group(1).strip().lower())
        view = _VIEW_ALIASES.get(raw_view, raw_view)
        return {
            "action": "view.navigate",
            "args": {"view": view},
            "label": f"Navigate to {view}",
        }

    # Sidebar / Right Rail / Right Rail Tab / Layout / Notch / Command Palette / Modal
    m = _SIDEBAR_RE.match(text)
    if m:
        verb = m.group(1).lower()
        args: Dict[str, Any] = {}
        if verb in ("open", "show", "expand"):
            args["open"] = True
        elif verb in ("close", "hide", "collapse"):
            args["open"] = False
        return {"action": "ui.toggleSidebar", "args": args, "label": f"{verb.capitalize()} sidebar"}

    m = _RIGHT_RAIL_RE.match(text)
    if m:
        verb = m.group(1).lower()
        args = {}
        if verb in ("open", "show", "expand"):
            args["open"] = True
        elif verb in ("close", "hide", "collapse"):
            args["open"] = False
        return {"action": "ui.toggleRightRail", "args": args, "label": f"{verb.capitalize()} right rail"}

    m = _RIGHT_RAIL_TAB_RE.match(text)
    if m:
        tab = m.group(1).lower()
        return {"action": "ui.setRightRailTab", "args": {"tab": tab}, "label": f"Show {tab} tab"}

    m = _LAYOUT_PRESET_RE.match(text)
    if m:
        preset = _normalize_layout_preset(m.group(1) or m.group(2))
        return {"action": "ui.setLayoutPreset", "args": {"preset": preset}, "label": f"Set layout to {preset}"}

    m = _NOTCH_MODE_RE.match(text)
    if m:
        verb = m.group(1).lower()
        if verb in ("hide", "minimize"):
            mode = "hidden"
        elif verb in ("show", "expand"):
            mode = "expanded"
        else:
            mode = "cycle"
        return {"action": "ui.setNotchMode", "args": {"mode": mode}, "label": f"{verb.capitalize()} notch"}

    if _COMMAND_PALETTE_RE.match(text):
        return {"action": "ui.openCommandPalette", "args": {}, "label": "Open command palette"}

    if _CLOSE_MODAL_RE.match(text):
        return {"action": "ui.closeModal", "args": {}, "label": "Close modal"}

    # Workspace CRUD
    if _WORKSPACE_LIST_RE.match(text):
        return {"action": "workspace.list", "args": {}, "label": "List workspaces"}

    m = _WORKSPACE_RENAME_RE.match(text)
    if m:
        name = m.group(1).strip().strip("\"'")
        return {"action": "workspace.rename", "args": {"name": name}, "label": f"Rename workspace to {name}"}

    if _WORKSPACE_CLOSE_RE.match(text):
        return {"action": "workspace.close", "args": {}, "label": "Close active workspace"}

    m = _WORKSPACE_TEMPLATE_RE.match(text)
    if m:
        raw_tpl = m.group(1).strip().lower()
        tpl: Any = int(raw_tpl) if raw_tpl.isdigit() else _WORD_COUNTS.get(raw_tpl, raw_tpl)
        return {"action": "workspace.setTemplate", "args": {"template": tpl}, "label": f"Set workspace template to {tpl}"}

    # Pane / Terminal ops
    pane_body, explicit_target = _strip_optional_pane_target(text, ctx)
    target = explicit_target if explicit_target is not None else _default_pane(ctx)

    if _PANE_CLEAR_RE.match(pane_body):
        return {
            "action": "pane.clear",
            "args": _pane_ref(target),
            "label": f"Clear {_pane_display(target, 'terminal')}",
        }

    if _PANE_RESTART_RE.match(pane_body):
        return {
            "action": "pane.restart",
            "args": _pane_ref(target),
            "label": f"Restart {_pane_display(target, 'terminal')}",
        }

    m = _PANE_RENAME_RE.match(text)
    if m:
        label = m.group(1).strip().strip("\"'")
        return {
            "action": "pane.rename",
            "args": {**_pane_ref(_default_pane(ctx)), "label": label},
            "label": f"Rename terminal to {label}",
        }

    m = _PANE_ZOOM_RE.match(pane_body)
    if m:
        z_args = dict(_pane_ref(target))
        if m.group(1):
            z_args["zoomed"] = False
            lbl = "Unzoom terminal"
        elif m.group(2):
            z_args["zoomed"] = True
            lbl = "Zoom terminal"
        else:
            lbl = "Toggle terminal zoom"
        return {"action": "pane.zoom", "args": z_args, "label": lbl}

    if _PANE_CLOSE_RE.match(pane_body):
        return {
            "action": "pane.close",
            "args": _pane_ref(target),
            "label": f"Close {_pane_display(target, 'terminal')}",
        }

    # Desks (Git Worktrees)
    if _DESK_LIST_RE.match(text):
        return {"action": "desk.list", "args": {}, "label": "List desks"}

    m = _DESK_DIFF_RE.match(text)
    if m:
        branch = (m.group(1) or m.group(2) or "").strip().strip("\"'")
        d_args: Dict[str, Any] = {"branch": branch} if branch else {}
        return {
            "action": "desk.diff",
            "args": d_args,
            "label": f"Show desk diff{f' ({branch})' if branch else ''}",
        }

    m = _DESK_MERGE_RE.match(text)
    if m:
        branch = m.group(1).strip().strip("\"'")
        return {"action": "desk.merge", "args": {"branch": branch}, "label": f"Merge desk {branch}"}

    m = _DESK_REMOVE_RE.match(text)
    if m:
        branch = m.group(1).strip().strip("\"'")
        return {"action": "desk.remove", "args": {"branch": branch}, "label": f"Remove desk {branch}"}

    # IDE & File ops
    m = _IDE_OPEN_FILE_RE.match(text)
    if m:
        path = m.group(1).strip().strip("\"'")
        return {"action": "ide.openFile", "args": {"path": path}, "label": f"Open file {path}"}

    if _IDE_SAVE_FILE_RE.match(text):
        return {"action": "ide.saveFile", "args": {}, "label": "Save active file"}

    if _IDE_CLOSE_FILE_RE.match(text):
        return {"action": "ide.closeFile", "args": {}, "label": "Close active file"}

    m = _IDE_SEARCH_FILES_RE.match(text)
    if m:
        query = m.group(1).strip().strip("\"'")
        return {"action": "ide.searchFiles", "args": {"query": query}, "label": f"Search files for {query}"}

    m = _IDE_CREATE_FILE_RE.match(text)
    if m:
        path = m.group(1).strip().strip("\"'")
        return {"action": "ide.createFile", "args": {"path": path}, "label": f"Create file {path}"}

    m = _IDE_RENAME_FILE_RE.match(text)
    if m:
        old_path = m.group(1).strip().strip("\"'")
        new_path = m.group(2).strip().strip("\"'")
        return {
            "action": "ide.renameFile",
            "args": {"oldPath": old_path, "newPath": new_path},
            "label": f"Rename file {old_path} to {new_path}",
        }

    m = _IDE_DELETE_FILE_RE.match(text)
    if m:
        path = m.group(1).strip().strip("\"'")
        return {"action": "ide.deleteFile", "args": {"path": path}, "label": f"Delete file {path}"}

    m = _IDE_DROP_FILE_RE.match(text)
    if m:
        path = m.group(1).strip().strip("\"'")
        dest_hint = m.group(2).strip().strip("\"'")
        dest_pane = _resolve_target_pane(dest_hint, ctx)
        return {
            "action": "ide.dropFileToTerminal",
            "args": {"path": path, **_pane_ref(dest_pane)},
            "label": f"Drop file {path} into {_pane_display(dest_pane, dest_hint)}",
        }

    # Blocker Triage / Notifications / Theme / Settings / Collab
    if _BLOCKER_NEXT_RE.match(text):
        return {"action": "blocker.next", "args": {}, "label": "Jump to next blocker"}

    if _NOTIF_DISMISS_RE.match(text):
        return {"action": "notifications.dismiss", "args": {}, "label": "Dismiss notifications"}

    m = _NOTIF_MUTE_RE.match(text)
    if m:
        muted = m.group(1).lower() == "mute"
        return {
            "action": "notifications.mute",
            "args": {"muted": muted},
            "label": f"{'Mute' if muted else 'Unmute'} notifications",
        }

    if _NOTIF_LIST_RE.match(text):
        return {"action": "notifications.list", "args": {}, "label": "Show notifications"}

    m = _SETTINGS_TAB_RE.match(text)
    if m:
        tab = m.group(1).lower()
        return {"action": "settings.openTab", "args": {"tab": tab}, "label": f"Open {tab} settings"}

    m = _THEME_SET_RE.match(text)
    if m:
        theme = (m.group(1) or m.group(2) or m.group(3) or "").strip().strip("\"'").lower()
        return {"action": "theme.set", "args": {"theme": theme}, "label": f"Set theme to {theme}"}

    m = _COLLAB_LAN_RE.match(text)
    if m:
        verb = m.group(1).lower()
        c_args: Dict[str, Any] = {}
        if verb in ("enable", "turn on"):
            c_args["enabled"] = True
        elif verb in ("disable", "turn off"):
            c_args["enabled"] = False
        return {"action": "collab.toggleLan", "args": c_args, "label": f"{verb.capitalize()} LAN collaboration"}

    return None


def _parse_single_intent(
    clause: str,
    context: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    text = clause.strip().strip(".,!?").strip()
    if not text:
        return None

    if _STOP_RE.match(text):
        return {
            "action": "skydive.stopAll",
            "args": {},
            "label": "Stop all running tasks",
        }

    platform_step = _parse_platform_intent(text, context)
    if platform_step is not None:
        return platform_step

    m = _VIEW_RE.match(text)
    if m:
        raw_view = re.sub(r"\s+", " ", m.group(1).strip().lower())
        view = _VIEW_ALIASES.get(raw_view, raw_view)
        return {
            "action": "view.navigate",
            "args": {"view": view},
            "label": f"Navigate to {view}",
        }

    m = _DESK_CREATE_RE.match(text)
    if m:
        branch = m.group(1).strip().strip("\"'")
        return {
            "action": "desk.create",
            "args": {"branch": branch},
            "label": f"Create desk for {branch}",
        }

    m = _WORKSPACE_CREATE_RE_1.match(text) or _WORKSPACE_CREATE_RE_2.match(text)
    if m:
        name = m.group(1).strip().strip("\"'")
        return {
            "action": "workspace.create",
            "args": {"name": name},
            "label": f"Create workspace {name}",
        }

    m = (
        _WORKSPACE_SWITCH_RE_1.match(text)
        or _WORKSPACE_SWITCH_RE_2.match(text)
        or _WORKSPACE_SWITCH_RE_3.match(text)
    )
    if m:
        name = m.group(1).strip().strip("\"'")
        return {
            "action": "workspace.switch",
            "args": {"name": name},
            "label": f"Switch to workspace {name}",
        }

    m = _PANE_ADD_RE.match(text)
    if m:
        pane_name = (m.group(1) or "").strip().strip("\"'")
        args: Dict[str, Any] = {"name": pane_name} if pane_name else {}
        return {
            "action": "pane.add",
            "args": args,
            "label": f"Spawn terminal pane{f' ({pane_name})' if pane_name else ''}",
        }

    m = _RUN_CMD_RE.match(text)
    if m:
        cmd = m.group(1).strip()
        return {
            "action": "pane.sendCommand",
            "args": {"command": cmd},
            "label": f"Run `{cmd}`",
        }

    return None


def _plan_deterministic(
    cleaned: str,
    context: Optional[Dict[str, Any]] = None,
) -> Optional[List[Dict[str, Any]]]:
    """Parse observed human-CLI intents, platform operator intents, single built-ins, or compound commands."""
    ctx = dict(context or {})

    # Check human-in-terminal intents first so free-text prompts aren't split by compound splitter.
    human_steps = _parse_human_cli_intent(cleaned, ctx)
    if human_steps:
        return human_steps

    # Try single clause first so a command like `run pytest && echo done` stays intact.
    single = _parse_single_intent(cleaned, ctx)
    if single is not None and not _COMPOUND_SPLIT_RE.search(cleaned):
        return [single]

    clauses = [c.strip() for c in _COMPOUND_SPLIT_RE.split(cleaned) if c.strip()]
    if len(clauses) > 1:
        parsed: List[Dict[str, Any]] = []
        for clause in clauses:
            step = _parse_single_intent(clause, ctx)
            if step is None:
                return None
            parsed.append(step)
        return parsed if parsed else None

    return [single] if single is not None else None


def _query_local_ollama(cleaned: str, context: Dict[str, Any]) -> Optional[List[Dict[str, Any]]]:
    """Best-effort strict JSON planning via local Ollama if already running."""
    base_url = (os.environ.get("OLLAMA_URL") or "http://127.0.0.1:11434").strip().rstrip("/")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    try:
        req = urllib.request.Request(f"{base_url}/api/tags", method="GET")
        with opener.open(req, timeout=0.6) as resp:
            if resp.status != 200:
                return None
            tags_data = json.loads(resp.read().decode("utf-8") or "{}")
    except Exception:
        return None

    models = tags_data.get("models") if isinstance(tags_data, dict) else None
    if not isinstance(models, list) or not models:
        return None
    model_name = str(models[0].get("name") or "").strip()
    if not model_name:
        return None

    prompt = (
        "You are Skydive, the voice planner for Task Orchestrator. "
        "Convert the user's voice request into a JSON object: "
        '{"steps": [{"action": "...", "args": {...}, "label": "..."}]}. '
        "Allowed actions: workspace.switch, workspace.create, pane.add, pane.focus, "
        "pane.observe, pane.editInput, pane.sendCommand, view.navigate, desk.create, "
        "desk.openTerminal, screen.capture, skydive.stopAll, prime.orchestrate. "
        "Prioritize observing the open workspace/terminals and acting inside the target CLI input box. "
        f"Context: {json.dumps(context, ensure_ascii=False)}\n"
        f"Transcript: {cleaned}\n"
        "Respond with JSON only."
    )
    body = json.dumps(
        {
            "model": model_name,
            "prompt": prompt,
            "format": "json",
            "stream": False,
        }
    ).encode("utf-8")

    try:
        gen_req = urllib.request.Request(
            f"{base_url}/api/generate",
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with opener.open(gen_req, timeout=3.0) as resp:
            if resp.status != 200:
                return None
            payload = json.loads(resp.read().decode("utf-8") or "{}")
        raw_response = payload.get("response") or ""
        parsed = json.loads(raw_response)
        steps = parsed.get("steps") if isinstance(parsed, dict) else None
        if isinstance(steps, list) and steps and all(isinstance(s, dict) and s.get("action") for s in steps):
            return steps
    except Exception:
        return None
    return None


def _is_meta_prompt_instruction(cleaned: str) -> bool:
    """Return True when the utterance is a meta-instruction addressed to Skydive."""
    _, was_meta = brain_mod.unwrap_meta_prompt(cleaned)
    return was_meta


def plan_voice_command(
    transcript: str,
    context: Optional[Dict[str, Any]] = None,
    *,
    allow_ollama: bool = True,
    allow_brain: Optional[bool] = None,
    allow_cloud: Optional[bool] = None,
    preferred_model: Optional[str] = None,
    preferred_runtime: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Route a voice transcript through wake-strip -> conversation -> skills -> deterministic/CLI -> brain -> screen-aware/terminal/Prime fallback."""
    ctx = dict(context or {})
    if allow_brain is None:
        allow_brain = allow_ollama
    effective_allow_cloud = (
        allow_cloud
        if allow_cloud is not None
        else (bool(ctx.get("allow_cloud")) if "allow_cloud" in ctx else None)
    )
    cleaned = strip_wake_phrase(transcript)
    if not cleaned:
        return {
            "ok": False,
            "transcript": transcript,
            "cleaned_transcript": "",
            "source": "empty",
            "tier": 0,
            "steps": [],
            "requires_approval": False,
            "summary": "Empty voice command after stripping wake phrase.",
        }

    # 1. Direct conversational / mic-check reply
    if _is_conversational(cleaned):
        reply = "Yes, I hear you. Ready in your active workspace."
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "conversation",
            "tier": 0,
            "matched_skill": None,
            "params": {},
            "reply": reply,
            "steps": [],
            "requires_approval": False,
            "summary": reply,
        }

    # 2. Trained / default voice skills
    matched = skills_mod.match_skill(cleaned, db_path=db_path)
    if matched is not None:
        steps = _annotate_steps(matched["steps"])
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "skill",
            "tier": 1,
            "matched_skill": matched["skill"],
            "match_type": matched["match_type"],
            "confidence": matched["confidence"],
            "params": matched["params"],
            "steps": steps,
            "requires_approval": any(s.get("requires_approval") for s in steps),
            "summary": f"Matched skill '{matched['skill']['name']}' ({len(steps)} step(s))",
        }

    is_meta_question = _is_screen_or_meta_question(cleaned)
    extracted_meta, is_meta_prompt = brain_mod.unwrap_meta_prompt(cleaned)

    # 2b. Explicit meta-wrapped prompt fast-path: strip ONLY the Skydive meta-wrapper and
    # transfer the user's exact prompt verbatim to the active terminal (no LLM rewriting!).
    if (
        not is_meta_question
        and is_meta_prompt
        and extracted_meta
        and not brain_mod.is_referential_payload(extracted_meta)
        and _has_live_panes(ctx)
        and not _EXPLICIT_PRIME_RE.search(cleaned)
    ):
        target = _default_pane(ctx)
        display = _pane_display(target, "terminal")
        ref = _pane_ref(target)
        # "type/write/draft ..." without explicit submit stays submit=False; send/ask/tell submits.
        wants_draft_only = bool(
            re.match(
                r"^(?:(?:please|can\s+you|i\s+(?:need|want)\s+you\s+to)\s+)*(?:type|write|draft)\b",
                cleaned,
                re.IGNORECASE,
            )
            and not _SUBMIT_SUFFIX_RE.search(cleaned)
        )
        submit_flag = not wants_draft_only
        unwrap_steps = _annotate_steps(
            [
                {
                    "action": "pane.focus",
                    "args": dict(ref),
                    "label": f"Focus {display}",
                },
                {
                    "action": "pane.sendCommand",
                    "args": {**ref, "command": extracted_meta, "submit": submit_flag},
                    "label": f"{'Send' if submit_flag else 'Type'} to {display}: {extracted_meta[:80]}",
                },
            ]
        )
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "deterministic_unwrap",
            "tier": 1,
            "matched_skill": None,
            "params": {},
            "reply": f"{'Sending' if submit_flag else 'Typing'} your prompt in {display}.",
            "steps": unwrap_steps,
            "requires_approval": any(s.get("requires_approval") for s in unwrap_steps),
            "summary": f"{'Send' if submit_flag else 'Type'} to {display}: {extracted_meta[:80]}",
        }

    # 3. Fast deterministic built-in + observed human-CLI intents (supports compound sentences)
    # Skip naive deterministic echoing for screen/meta questions or purely referential meta-prompts
    # so the Skydive Agent Brain gets first crack at reading screen context.
    if not is_meta_question and not is_meta_prompt:
        det_steps = _plan_deterministic(cleaned, ctx)
        if det_steps:
            steps = _annotate_steps(det_steps)
            return {
                "ok": True,
                "transcript": transcript,
                "cleaned_transcript": cleaned,
                "source": "deterministic",
                "tier": 1,
                "matched_skill": None,
                "params": {},
                "steps": steps,
                "requires_approval": any(s.get("requires_approval") for s in steps),
                "summary": f"Planned {len(steps)} deterministic step(s)",
            }

    # 3b. Direct verbatim passthrough for long session prompts (>= 25 words or >= 160 chars)
    # when an active terminal/CLI is open. Short prompts stay untouched and continue to the Brain,
    # while long coding/session prompts are transferred verbatim without a local LLM hijacking,
    # refusing, or replacing them with shell commands like `ls -la`.
    word_count = len(cleaned.split())
    if (
        not is_meta_question
        and not is_meta_prompt
        and (word_count >= 25 or len(cleaned) >= 160)
        and _has_live_panes(ctx)
        and not _EXPLICIT_PRIME_RE.search(cleaned)
        and not brain_mod.is_referential_payload(cleaned)
    ):
        target = _default_pane(ctx)
        display = _pane_display(target, "terminal")
        ref = _pane_ref(target)
        single_line_prompt = re.sub(r"\s*\r?\n\s*", " ", cleaned).strip()
        long_steps = _annotate_steps(
            [
                {
                    "action": "pane.focus",
                    "args": dict(ref),
                    "label": f"Focus {display}",
                },
                {
                    "action": "pane.sendCommand",
                    "args": {**ref, "command": single_line_prompt, "submit": True},
                    "label": f"Send prompt to {display}: {single_line_prompt[:80]}",
                },
            ]
        )
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "direct_long_prompt",
            "tier": 1,
            "matched_skill": None,
            "params": {},
            "reply": f"Sending your prompt to {display}.",
            "steps": long_steps,
            "requires_approval": any(s.get("requires_approval") for s in long_steps),
            "summary": f"Send prompt to {display}: {single_line_prompt[:80]}",
        }

    # 4. True Skydive Agent Brain (Ollama -> LM Studio; optional cloud fallback)
    if allow_brain:
        brain_res = brain_mod.plan_with_brain(
            cleaned,
            ctx,
            allow_cloud=effective_allow_cloud,
            preferred_model=preferred_model,
            preferred_runtime=preferred_runtime,
        )
        if brain_res:
            steps = _annotate_steps(brain_res.get("steps") or [])
            reply = str(brain_res.get("reply") or "").strip()
            return {
                "ok": True,
                "transcript": transcript,
                "cleaned_transcript": cleaned,
                "source": brain_res["source"],
                "model": brain_res.get("model"),
                "tier": 2,
                "matched_skill": None,
                "params": {},
                "thought": brain_res.get("thought") or "",
                "reply": reply,
                "steps": steps,
                "requires_approval": any(s.get("requires_approval") for s in steps),
                "summary": reply or f"Planned {len(steps)} step(s) via {brain_res['source']}",
            }

    # 5. Smart Screen-Aware Offline Fallback (never echo screen/meta questions verbatim into the CLI!)
    if is_meta_question:
        reply = _summarize_observed_screen(ctx)
        if _WRITE_SOMETHING_RE.search(cleaned):
            target = _default_pane(ctx)
            display = _pane_display(target, "terminal")
            ref = _pane_ref(target)
            write_steps = _annotate_steps(
                [
                    {
                        "action": "pane.focus",
                        "args": dict(ref),
                        "label": f"Focus {display}",
                    },
                    {
                        "action": "pane.sendCommand",
                        "args": {
                            **ref,
                            "command": "Hello from Skydive! I can see your active CLI.",
                            "submit": False,
                        },
                        "label": f"Type message in {display}",
                    },
                ]
            )
            reply = f"{reply} I typed a test message into your CLI input box."
            return {
                "ok": True,
                "transcript": transcript,
                "cleaned_transcript": cleaned,
                "source": "screen_observe",
                "tier": 2,
                "matched_skill": None,
                "params": {},
                "reply": reply,
                "steps": write_steps,
                "requires_approval": any(s.get("requires_approval") for s in write_steps),
                "summary": reply,
            }
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "screen_observe",
            "tier": 2,
            "matched_skill": None,
            "params": {},
            "reply": reply,
            "steps": [],
            "requires_approval": False,
            "summary": reply,
        }

    # 6. Smart fallback: prefer the active observed terminal pane unless Prime/multi-agent was requested
    extracted_meta, was_meta = brain_mod.unwrap_meta_prompt(cleaned)
    if was_meta and not extracted_meta:
        reply = (
            "Skydive's AI Brain is currently offline, so I couldn't extract the referenced "
            "prompt from your screen. Please start a local model or enable cloud fallback, "
            "or speak the exact prompt you want sent."
        )
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "meta_needs_brain",
            "tier": 2,
            "matched_skill": None,
            "params": {},
            "reply": reply,
            "steps": [],
            "requires_approval": False,
            "summary": reply,
        }

    if _has_live_panes(ctx) and not _EXPLICIT_PRIME_RE.search(cleaned):
        target = _default_pane(ctx)
        display = _pane_display(target, "terminal")
        ref = _pane_ref(target)
        command_to_send = extracted_meta if (was_meta and extracted_meta) else cleaned
        terminal_steps = _annotate_steps(
            [
                {
                    "action": "pane.focus",
                    "args": dict(ref),
                    "label": f"Focus {display}",
                },
                {
                    "action": "pane.sendCommand",
                    "args": {**ref, "command": command_to_send, "submit": True},
                    "label": f"Send to {display}: {command_to_send[:80]}",
                },
            ]
        )
        return {
            "ok": True,
            "transcript": transcript,
            "cleaned_transcript": cleaned,
            "source": "terminal_fallback",
            "tier": 2,
            "matched_skill": None,
            "params": {},
            "steps": terminal_steps,
            "requires_approval": any(s.get("requires_approval") for s in terminal_steps),
            "summary": f"Send to {display}: {command_to_send[:80]}",
        }

    # 7. Qwen Prime delegation fallback (explicit Prime/multi-agent or no live panes)
    prime_steps = _annotate_steps(
        [
            {
                "action": "prime.orchestrate",
                "args": {"prompt": cleaned, "context": ctx},
                "label": f"Delegate to Qwen Prime: {cleaned[:80]}",
            }
        ]
    )
    return {
        "ok": True,
        "transcript": transcript,
        "cleaned_transcript": cleaned,
        "source": "prime_fallback",
        "tier": 3,
        "matched_skill": None,
        "params": {},
        "steps": prime_steps,
        "requires_approval": False,
        "summary": "Delegated complex request to Qwen Prime orchestrator.",
    }
