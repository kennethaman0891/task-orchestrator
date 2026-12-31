"""Unit tests for Skydive / Freefall Wake-Word, Skills, Planner & Audit."""
from __future__ import annotations

import base64
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

_BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from skydive import audit, brain, planner, skills, wakeword


class TestSkydiveAudit(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.audit_path = Path(self._tmp.name) / "skydive_audit.jsonl"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_log_list_and_tamper_evident_chain(self) -> None:
        e1 = audit.log_event({"type": "voice_plan", "transcript": "run tests"}, path=self.audit_path)
        e2 = audit.log_event({"type": "skill_saved", "name": "Deploy"}, path=self.audit_path)

        self.assertEqual(e1["prev_hash"], "GENESIS")
        self.assertEqual(e2["prev_hash"], e1["hash"])
        self.assertTrue(len(e1["hash"]) == 64)

        events = audit.list_events(limit=10, path=self.audit_path)
        self.assertEqual(len(events), 2)
        self.assertEqual(events[0]["type"], "skill_saved")  # newest first
        self.assertEqual(events[1]["type"], "voice_plan")

        check = audit.verify_chain(path=self.audit_path)
        self.assertTrue(check["valid"])
        self.assertEqual(check["checked"], 2)

        # Tamper with the first line and confirm verification fails
        lines = self.audit_path.read_text(encoding="utf-8").splitlines()
        tampered = json.loads(lines[0])
        tampered["transcript"] = "rm -rf /"
        lines[0] = json.dumps(tampered)
        self.audit_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        broken = audit.verify_chain(path=self.audit_path)
        self.assertFalse(broken["valid"])
        self.assertEqual(broken["broken_index"], 0)


class TestSkydiveSkills(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "skydive_skills.sqlite"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_default_seeds_and_crud(self) -> None:
        seeded = skills.list_skills(db_path=self.db_path)
        self.assertEqual(len(seeded), 3)
        triggers = {s["trigger_phrase"] for s in seeded}
        self.assertIn("start my full stack", triggers)
        self.assertIn("run tests", triggers)
        self.assertIn("create isolated desk for {branch}", triggers)

        saved = skills.save_skill(
            name="Deploy Staging",
            trigger_phrase="deploy staging",
            description="Push staging build",
            steps=[{"action": "pane.sendCommand", "args": {"command": "npm run deploy:staging"}}],
            db_path=self.db_path,
        )
        self.assertTrue(saved["id"].startswith("skill-"))
        self.assertEqual(len(skills.list_skills(db_path=self.db_path)), 4)

        # Update existing skill
        updated = skills.save_skill(
            name="Deploy Staging v2",
            trigger_phrase="deploy staging now",
            steps=[{"action": "pane.sendCommand", "args": {"command": "npm run deploy"}}],
            skill_id=saved["id"],
            db_path=self.db_path,
        )
        self.assertEqual(updated["id"], saved["id"])
        self.assertEqual(updated["name"], "Deploy Staging v2")

        # Delete
        self.assertTrue(skills.delete_skill(saved["id"], db_path=self.db_path))
        self.assertFalse(skills.delete_skill(saved["id"], db_path=self.db_path))
        self.assertEqual(len(skills.list_skills(db_path=self.db_path)), 3)

    def test_exact_fuzzy_and_slot_matching(self) -> None:
        exact = skills.match_skill("Run Tests!", db_path=self.db_path)
        self.assertIsNotNone(exact)
        self.assertEqual(exact["match_type"], "exact")
        self.assertEqual(exact["skill"]["use_count"], 1)
        self.assertEqual(exact["steps"][1]["args"]["command"], "pytest -q")

        slot_match = skills.match_skill(
            "create isolated desk for feature/auth-v2", db_path=self.db_path
        )
        self.assertIsNotNone(slot_match)
        self.assertEqual(slot_match["match_type"], "slot")
        self.assertEqual(slot_match["params"], {"branch": "feature/auth-v2"})
        actions = [s["action"] for s in slot_match["steps"]]
        self.assertEqual(actions, ["desk.create", "desk.openTerminal", "view.navigate"])
        self.assertEqual(slot_match["steps"][0]["args"]["branch"], "feature/auth-v2")
        self.assertEqual(slot_match["steps"][1]["args"]["branch"], "feature/auth-v2")
        self.assertEqual(slot_match["steps"][2]["args"]["view"], "grid")

        fuzzy = skills.match_skill("start my full stak", db_path=self.db_path)
        self.assertIsNotNone(fuzzy)
        self.assertEqual(fuzzy["match_type"], "fuzzy")


class TestSkydiveWakeword(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.wake_dir = Path(self._tmp.name) / "wake_models"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_status_config_enroll_calibrate_and_clear(self) -> None:
        status = wakeword.get_wake_status(base_dir=self.wake_dir)
        self.assertEqual(status["phrase"], "Hey Task Orchestrator")
        self.assertAlmostEqual(status["sensitivity"], 0.72)
        self.assertTrue(status["speaker_lock"])
        self.assertIn("sherpa_onnx_available", status)
        self.assertIn("openwakeword_available", status)
        self.assertIn("piper_model_present", status)
        self.assertEqual(len(status["samples"]), 5)
        self.assertEqual(status["enrolled_count"], 0)

        # Calibration fails cleanly with 0 samples
        empty_cal = wakeword.calibrate_wakeword(base_dir=self.wake_dir)
        self.assertFalse(empty_cal["ok"])

        # Update config
        updated = wakeword.update_wake_config(
            phrase="Hey Skydive",
            engine="sherpa-onnx",
            sensitivity=0.80,
            speaker_lock=False,
            wake_chime=True,
            base_dir=self.wake_dir,
        )
        self.assertEqual(updated["phrase"], "Hey Skydive")
        self.assertAlmostEqual(updated["sensitivity"], 0.80)
        self.assertFalse(updated["speaker_lock"])

        # Enroll 3 samples (base64 + metadata-only)
        sample_b64 = base64.b64encode(b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 64).decode("ascii")
        r1 = wakeword.enroll_sample(1, sample_b64, "Normal tone", base_dir=self.wake_dir)
        self.assertTrue(r1["ok"])
        self.assertEqual(r1["enrolled_count"], 1)
        self.assertTrue((self.wake_dir / "samples" / "slot_1.wav").exists())

        wakeword.enroll_sample(2, f"data:audio/wav;base64,{sample_b64}", "Quiet tone", base_dir=self.wake_dir)
        wakeword.enroll_sample(3, "", "Metadata only", base_dir=self.wake_dir)

        with self.assertRaises(ValueError):
            wakeword.enroll_sample(6, sample_b64, "Invalid slot", base_dir=self.wake_dir)

        # Calibrate
        report = wakeword.calibrate_wakeword(base_dir=self.wake_dir)
        self.assertTrue(report["ok"])
        self.assertTrue(report["calibrated"])
        self.assertEqual(report["sample_count"], 3)
        kw_path = Path(report["keywords_file"])
        self.assertTrue(kw_path.exists())
        self.assertIn("HEY SKYDIVE", kw_path.read_text(encoding="utf-8"))

        # Clear samples
        cleared = wakeword.clear_samples(base_dir=self.wake_dir)
        self.assertEqual(cleared["enrolled_count"], 0)
        self.assertFalse(cleared["calibrated"])


class TestSkydivePlanner(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "skydive_skills.sqlite"

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_compound_voice_planning(self) -> None:
        plan = planner.plan_voice_command(
            "Hey Task Orchestrator, open tto-golden workspace, spawn a terminal, and run pytest",
            context={"active_workspace": "default"},
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(plan["ok"])
        self.assertEqual(plan["source"], "deterministic")
        self.assertFalse(plan["requires_approval"])
        actions = [s["action"] for s in plan["steps"]]
        self.assertEqual(actions, ["workspace.switch", "pane.add", "pane.sendCommand"])
        self.assertEqual(plan["steps"][0]["args"]["name"], "tto-golden")
        self.assertEqual(plan["steps"][2]["args"]["command"], "pytest")
        self.assertEqual(plan["steps"][2]["safety"], "SAFE")

    def test_destructive_command_classification(self) -> None:
        # git push --force is classified by backend/remote/safety.py as BLOCKED -> requires_approval=True
        force_plan = planner.plan_voice_command(
            "Hey Skydive, run git push --force",
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(force_plan["ok"])
        self.assertTrue(force_plan["requires_approval"])
        step = force_plan["steps"][0]
        self.assertEqual(step["action"], "pane.sendCommand")
        self.assertIn(step["safety"], ("DANGEROUS", "BLOCKED"))
        self.assertTrue(step["requires_approval"])

        # git reset --hard is classified by backend/remote/safety.py as DANGEROUS -> requires_approval=True
        reset_plan = planner.plan_voice_command(
            "execute git reset --hard HEAD~1",
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(reset_plan["ok"])
        self.assertTrue(reset_plan["requires_approval"])
        self.assertEqual(reset_plan["steps"][0]["safety"], "DANGEROUS")
        self.assertTrue(reset_plan["steps"][0]["requires_approval"])

    def test_skill_priority_view_nav_stop_and_prime_fallback(self) -> None:
        # Skill takes precedence
        skill_plan = planner.plan_voice_command(
            "Hey Task Orchestrator, create isolated desk for fix/login-bug",
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(skill_plan["source"], "skill")
        self.assertEqual(skill_plan["steps"][0]["action"], "desk.create")
        self.assertEqual(skill_plan["steps"][0]["args"]["branch"], "fix/login-bug")

        # View navigation
        nav_plan = planner.plan_voice_command(
            "open prime studio", allow_ollama=False, db_path=self.db_path
        )
        self.assertEqual(nav_plan["source"], "deterministic")
        self.assertEqual(nav_plan["steps"][0]["action"], "view.navigate")
        self.assertEqual(nav_plan["steps"][0]["args"]["view"], "agent")

        # Stop all
        stop_plan = planner.plan_voice_command(
            "stop everything", allow_ollama=False, db_path=self.db_path
        )
        self.assertEqual(stop_plan["steps"][0]["action"], "skydive.stopAll")

        # Complex coding request falls back to Qwen Prime delegation
        prime_plan = planner.plan_voice_command(
            "refactor the authentication middleware to support refresh token rotation",
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(prime_plan["source"], "prime_fallback")
        self.assertEqual(prime_plan["steps"][0]["action"], "prime.orchestrate")

    def test_conversational_reply(self) -> None:
        plan = planner.plan_voice_command(
            "Hey Task Orchestrator, can you hear me?",
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(plan["ok"])
        self.assertEqual(plan["source"], "conversation")
        self.assertEqual(plan["steps"], [])
        self.assertFalse(plan["requires_approval"])
        self.assertTrue(bool(plan.get("reply")))

    def test_human_cli_computer_use_planning(self) -> None:
        ctx = {
            "active_workspace": "tto-golden",
            "focused_terminal": {"paneId": "p1", "label": "Claude #1", "cli": "claude", "category": "agent"},
            "panes": [
                {"paneId": "p1", "label": "Claude #1", "cli": "claude", "category": "agent", "busy": False},
                {"paneId": "p2", "label": "Codex #2", "cli": "codex", "category": "agent", "busy": False},
            ],
        }

        tell_plan = planner.plan_voice_command(
            "tell claude to fix the login bug",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(tell_plan["ok"])
        self.assertEqual([s["action"] for s in tell_plan["steps"]], ["pane.focus", "pane.sendCommand"])
        self.assertEqual(tell_plan["steps"][0]["args"]["paneId"], "p1")
        self.assertEqual(tell_plan["steps"][1]["args"]["paneId"], "p1")
        self.assertEqual(tell_plan["steps"][1]["args"]["command"], "fix the login bug")
        self.assertTrue(tell_plan["steps"][1]["args"]["submit"])

        type_plan = planner.plan_voice_command(
            "type hello world in codex",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(type_plan["ok"])
        self.assertEqual(len(type_plan["steps"]), 1)
        self.assertEqual(type_plan["steps"][0]["action"], "pane.sendCommand")
        self.assertEqual(type_plan["steps"][0]["args"]["paneId"], "p2")
        self.assertEqual(type_plan["steps"][0]["args"]["command"], "hello world")
        self.assertFalse(type_plan["steps"][0]["args"]["submit"])

        clear_plan = planner.plan_voice_command(
            "clear the prompt",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(clear_plan["steps"][0]["action"], "pane.editInput")
        self.assertEqual(clear_plan["steps"][0]["args"]["operation"], "clear")
        self.assertEqual(clear_plan["steps"][0]["args"]["paneId"], "p1")

        del_word_plan = planner.plan_voice_command(
            "delete the last word",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(del_word_plan["steps"][0]["action"], "pane.editInput")
        self.assertEqual(del_word_plan["steps"][0]["args"]["operation"], "delete_word")
        self.assertEqual(del_word_plan["steps"][0]["args"]["paneId"], "p1")

        observe_plan = planner.plan_voice_command(
            "observe claude",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(observe_plan["steps"][0]["action"], "pane.observe")
        self.assertEqual(observe_plan["steps"][0]["args"]["paneId"], "p1")
        self.assertEqual(observe_plan["steps"][0]["args"]["lines"], 30)

        # Smart fallback routes to observed focused pane when Prime isn't explicitly mentioned
        fallback_plan = planner.plan_voice_command(
            "refactor the authentication middleware to support refresh token rotation",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(fallback_plan["source"], "terminal_fallback")
        self.assertEqual([s["action"] for s in fallback_plan["steps"]], ["pane.focus", "pane.sendCommand"])
        self.assertEqual(fallback_plan["steps"][1]["args"]["paneId"], "p1")

        # Normal prompt mentioning "orchestrate" stays in the open terminal (not hijacked)
        in_terminal = planner.plan_voice_command(
            "launch your UI UX agents and orchestrate among yourselves",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(in_terminal["source"], "terminal_fallback")
        self.assertEqual([s["action"] for s in in_terminal["steps"]], ["pane.focus", "pane.sendCommand"])

        # Explicit Qwen Prime request still routes to prime.orchestrate
        explicit_prime = planner.plan_voice_command(
            "delegate to prime to refactor the auth middleware",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertEqual(explicit_prime["source"], "prime_fallback")
        self.assertEqual(explicit_prime["steps"][0]["action"], "prime.orchestrate")

    def test_screen_question_and_write_something_offline_fallback(self) -> None:
        ctx = {
            "active_workspace": "tto-golden",
            "active_app": "Terminal",
            "focused_terminal": {
                "paneId": "p1",
                "label": "Antigravity CLI",
                "cli": "antigravity",
                "category": "agent",
                "lastLines": [
                    "Antigravity CLI 1.6.6",
                    "Working directory: /Users/kennethaman/tto-golden",
                    "> ",
                ],
            },
            "panes": [
                {
                    "paneId": "p1",
                    "label": "Antigravity CLI",
                    "cli": "antigravity",
                    "category": "agent",
                }
            ],
        }

        plan = planner.plan_voice_command(
            "Hey Task Orchestrator, can you actually see my screen? I need you to write something on there.",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(plan["ok"])
        self.assertEqual(plan["source"], "screen_observe")
        self.assertIn("Antigravity", plan["reply"])
        self.assertEqual([s["action"] for s in plan["steps"]], ["pane.focus", "pane.sendCommand"])
        send_args = plan["steps"][1]["args"]
        self.assertEqual(send_args["paneId"], "p1")
        self.assertFalse(send_args["submit"])
        self.assertNotIn("can you actually see my screen", send_args["command"].lower())
        self.assertTrue(len(send_args["command"].strip()) > 0)

    def test_pure_whats_on_my_screen_offline_fallback(self) -> None:
        ctx = {
            "focused_terminal": {
                "paneId": "p1",
                "label": "Antigravity",
                "cli": "antigravity",
                "lastLines": [
                    "Antigravity CLI 1.6.6",
                    "Ready for input",
                ],
            },
            "panes": [{"paneId": "p1", "label": "Antigravity", "cli": "antigravity"}],
        }

        plan = planner.plan_voice_command(
            "what's on my screen?",
            context=ctx,
            allow_ollama=False,
            db_path=self.db_path,
        )
        self.assertTrue(plan["ok"])
        self.assertEqual(plan["source"], "screen_observe")
        self.assertEqual(plan["steps"], [])
        self.assertFalse(plan["requires_approval"])
        self.assertIn("Antigravity", plan["reply"])
        self.assertIn("1.6.6", plan["reply"])

    def test_brain_integration_with_safety_annotation(self) -> None:
        ctx = {
            "focused_terminal": {
                "paneId": "p1",
                "label": "Antigravity CLI",
                "cli": "antigravity",
                "lastLines": ["Antigravity CLI 1.6.6"],
            },
            "panes": [{"paneId": "p1", "label": "Antigravity CLI", "cli": "antigravity"}],
        }
        mocked_result = {
            "source": "brain:openai",
            "model": "gpt-4o-mini",
            "thought": "User wants to check screen and run a dangerous reset.",
            "reply": "I see Antigravity CLI 1.6.6. Resetting requires approval.",
            "steps": [
                {"action": "pane.focus", "args": {"paneId": "p1"}, "label": "Focus Antigravity CLI"},
                {
                    "action": "pane.sendCommand",
                    "args": {"paneId": "p1", "command": "git reset --hard HEAD~1", "submit": True},
                    "label": "Reset repo",
                },
            ],
        }
        with mock.patch("skydive.brain.plan_with_brain", return_value=mocked_result) as mock_brain:
            plan = planner.plan_voice_command(
                "Hey Task Orchestrator, can you see my screen? Reset git hard.",
                context=ctx,
                allow_ollama=True,
                db_path=self.db_path,
            )

        mock_brain.assert_called_once()
        self.assertTrue(plan["ok"])
        self.assertEqual(plan["source"], "brain:openai")
        self.assertEqual(plan["model"], "gpt-4o-mini")
        self.assertEqual(plan["reply"], mocked_result["reply"])
        self.assertTrue(plan["requires_approval"])
        self.assertEqual(plan["steps"][1]["safety"], "DANGEROUS")
        self.assertTrue(plan["steps"][1]["requires_approval"])


class TestSkydiveBrain(unittest.TestCase):
    def test_sanitize_context_strips_screen_thumbnail_b64(self) -> None:
        secret_b64 = "SUPER_SECRET_LARGE_BASE64_IMAGE_PAYLOAD"
        ctx = {
            "active_workspace": "tto-golden",
            "screen_thumbnail_b64": f"data:image/jpeg;base64,{secret_b64}",
            "nested": {
                "keep": True,
                "screen_thumbnail_b64": "NESTED_IMAGE_PAYLOAD",
            },
        }
        stripped = brain.sanitize_context_for_prompt(ctx)
        self.assertNotIn("screen_thumbnail_b64", stripped)
        self.assertNotIn("screen_thumbnail_b64", stripped["nested"])
        self.assertTrue(stripped["nested"]["keep"])

        prompt = brain.build_user_prompt("what is on my screen?", ctx)
        self.assertNotIn(secret_b64, prompt)
        self.assertNotIn("NESTED_IMAGE_PAYLOAD", prompt)
        self.assertIn("tto-golden", prompt)

        # Original dict is preserved so vision providers still receive the image
        self.assertIn("screen_thumbnail_b64", ctx)
        media_type, raw_b64 = brain._extract_thumbnail(ctx)
        self.assertEqual(media_type, "image/jpeg")
        self.assertEqual(raw_b64, secret_b64)

    def test_sanitize_brain_response_filters_and_allows_empty_steps(self) -> None:
        raw_reply_only = json.dumps({
            "thought": "User asked a read-only question.",
            "reply": "I see Antigravity CLI 1.6.6 open in tto-golden.",
            "steps": [],
        })
        parsed = brain.sanitize_brain_response(raw_reply_only, provider="gemini", model="gemini-2.0-flash")
        self.assertIsNotNone(parsed)
        self.assertEqual(parsed["source"], "brain:gemini")
        self.assertEqual(parsed["model"], "gemini-2.0-flash")
        self.assertEqual(parsed["steps"], [])
        self.assertIn("Antigravity", parsed["reply"])

        raw_mixed = """```json
        {
          "thought": "Filter bad actions.",
          "reply": "Focused pane and captured screen.",
          "steps": [
            {"action": "bogus.action", "args": {}},
            {"action": "view.navigate", "args": {"view": "not-a-view"}},
            {"action": "pane.editInput", "args": {"operation": "explode"}},
            {"action": "pane.sendCommand", "args": "not-a-dict"},
            {"action": "pane.sendCommand", "args": {"command": ""}},
            {"action": "screen.capture", "args": {}, "label": "Capture"},
            {"action": "pane.focus", "args": {"paneId": "p1"}, "label": "Focus"}
          ]
        }
        ```"""
        filtered = brain.sanitize_brain_response(raw_mixed, provider="anthropic", model="claude-3-5-haiku-latest")
        self.assertIsNotNone(filtered)
        self.assertEqual([s["action"] for s in filtered["steps"]], ["screen.capture", "pane.focus"])

        self.assertIsNone(brain.sanitize_brain_response('{"thought":"only","reply":"","steps":[]}', provider="ollama", model="m"))
        self.assertIsNone(brain.sanitize_brain_response("not json at all", provider="ollama", model="m"))

    def test_select_ollama_model_text_ranking_and_penalties(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TTO_SKYDIVE_OLLAMA_MODEL", None)
            models = [
                "tinyllama:latest",
                "sms-auth-agent:latest",
                "qwen2.5:0.5b",
                "nomic-embed-text:latest",
                "llama3.3:70b",
                "qwen3.5:9b-mlx",
                "qwen3.5:14b",
                "qwen3.5:27b",
                "qwen3.5-agentic:latest",
            ]
            self.assertEqual(brain.select_ollama_model(models), "qwen3.5-agentic:latest")
            models.remove("qwen3.5-agentic:latest")
            self.assertEqual(brain.select_ollama_model(models), "qwen3.5:27b")
            models.remove("qwen3.5:27b")
            self.assertEqual(brain.select_ollama_model(models), "qwen3.5:14b")
            models.remove("qwen3.5:14b")
            self.assertEqual(brain.select_ollama_model(models), "qwen3.5:9b-mlx")

            # Strong 14B-32B models are NOT penalized; 70b and tiny models ARE penalized behind llama3.2
            self.assertEqual(
                brain.select_ollama_model(["qwen2.5-coder:32b", "llama3.2:latest"]),
                "qwen2.5-coder:32b",
            )
            self.assertEqual(
                brain.select_ollama_model(["llama3.3:70b", "tinyllama:latest", "qwen2.5:1b", "llama3.2:latest"]),
                "llama3.2:latest",
            )

            # Env override wins
            with mock.patch.dict(os.environ, {"TTO_SKYDIVE_OLLAMA_MODEL": "custom-local:latest"}):
                self.assertEqual(brain.select_ollama_model(models), "custom-local:latest")

    def test_unwrap_meta_prompt_cases(self) -> None:
        # Exact screenshot utterance
        extracted, was_meta = brain.unwrap_meta_prompt(
            "I need you to send a prompt in the screen which you are seeing is that "
            "I need you to do the changes accordingly which are required"
        )
        self.assertTrue(was_meta)
        self.assertEqual(extracted, "Do the changes accordingly which are required")

        # Pure referential meta-instructions (no inline payload)
        for ref_utterance in (
            "I need you to send the above prompt",
            "send this prompt",
            "paste the prompt above",
            "send that prompt in the text box",
            "enter the above prompt in the terminal",
        ):
            ext, meta = brain.unwrap_meta_prompt(ref_utterance)
            self.assertTrue(meta, f"Expected meta=True for {ref_utterance!r}")
            self.assertIsNone(ext, f"Expected extracted=None for {ref_utterance!r}")

        # Text-box and generic-terminal meta wrappers
        ext, meta = brain.unwrap_meta_prompt("enter in the text box that fix the auth bug")
        self.assertTrue(meta)
        self.assertEqual(ext, "Fix the auth bug")

        ext, meta = brain.unwrap_meta_prompt("type in the input box: git status")
        self.assertTrue(meta)
        self.assertEqual(ext, "git status")

        ext, meta = brain.unwrap_meta_prompt("tell the active terminal to run pytest")
        self.assertTrue(meta)
        self.assertEqual(ext, "Run pytest")

        # Normal non-meta commands must NOT be flagged
        for normal in (
            "run pytest",
            "fix the login bug",
            "tell claude to fix login bug",
            "type hello world in codex",
        ):
            ext, meta = brain.unwrap_meta_prompt(normal)
            self.assertFalse(meta, f"Expected meta=False for {normal!r}")
            self.assertIsNone(ext)

    def test_sanitize_brain_response_unwraps_leaked_meta_instructions(self) -> None:
        leaked_with_payload = json.dumps({
            "thought": "Send user request",
            "reply": "Sending prompt.",
            "steps": [
                {"action": "pane.focus", "args": {"paneId": "p1"}, "label": "Focus"},
                {
                    "action": "pane.sendCommand",
                    "args": {
                        "paneId": "p1",
                        "command": "I need you to send a prompt in the screen which you are seeing is that I need you to do the changes accordingly which are required",
                        "submit": True,
                    },
                    "label": "Send",
                },
            ],
        })
        sanitized = brain.sanitize_brain_response(
            leaked_with_payload,
            provider="ollama",
            model="qwen3.5:9b",
        )
        self.assertIsNotNone(sanitized)
        self.assertEqual(
            sanitized["steps"][1]["args"]["command"],
            "Do the changes accordingly which are required",
        )

        leaked_referential = json.dumps({
            "thought": "Send above prompt",
            "reply": "",
            "steps": [
                {"action": "pane.focus", "args": {"paneId": "p1"}, "label": "Focus"},
                {
                    "action": "pane.sendCommand",
                    "args": {"paneId": "p1", "command": "I need you to send the above prompt", "submit": True},
                    "label": "Send",
                },
            ],
        })
        sanitized_ref = brain.sanitize_brain_response(
            leaked_referential,
            provider="ollama",
            model="qwen3.5:9b",
        )
        self.assertIsNotNone(sanitized_ref)
        self.assertEqual(sanitized_ref["steps"], [])
        self.assertTrue(bool(sanitized_ref["reply"]))

    def test_meta_prompt_offline_fallback_never_dumps_meta_wrapper(self) -> None:
        ctx = {
            "focused_terminal": {"paneId": "p1", "label": "Antigravity CLI", "cli": "antigravity"},
            "panes": [{"paneId": "p1", "label": "Antigravity CLI", "cli": "antigravity"}],
        }
        tmp_db = Path(tempfile.mkdtemp()) / "skills.sqlite"
        try:
            plan = planner.plan_voice_command(
                "I need you to send a prompt in the screen which you are seeing is that "
                "I need you to do the changes accordingly which are required",
                context=ctx,
                allow_ollama=False,
                db_path=tmp_db,
            )
            self.assertTrue(plan["ok"])
            self.assertEqual(plan["source"], "terminal_fallback")
            sent_cmd = plan["steps"][1]["args"]["command"]
            self.assertNotIn("screen which you are seeing", sent_cmd.lower())
            self.assertEqual(sent_cmd, "Do the changes accordingly which are required")

            ref_plan = planner.plan_voice_command(
                "I need you to send the above prompt",
                context=ctx,
                allow_ollama=False,
                db_path=tmp_db,
            )
            self.assertTrue(ref_plan["ok"])
            self.assertEqual(ref_plan["source"], "meta_needs_brain")
            self.assertEqual(ref_plan["steps"], [])
            self.assertIn("offline", ref_plan["reply"].lower())
        finally:
            if tmp_db.exists():
                tmp_db.unlink()
            tmp_db.parent.rmdir()

    def test_select_ollama_model_vision_priority(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TTO_SKYDIVE_OLLAMA_VISION_MODEL", None)
            models = [
                "qwen3.5-agentic:latest",
                "llava:latest",
                "gemma4:latest",
                "llama3.2-vision:latest",
            ]
            self.assertEqual(
                brain.select_ollama_model(models, needs_vision=True),
                "gemma4:latest",
            )
            self.assertEqual(
                brain.select_ollama_model(["qwen3.5-agentic:latest", "llama3.2-vision:latest", "llava:latest"], needs_vision=True),
                "llama3.2-vision:latest",
            )
            self.assertIsNone(
                brain.select_ollama_model(["qwen3.5-agentic:latest", "llama3.2:latest"], needs_vision=True)
            )

            with mock.patch.dict(os.environ, {"TTO_SKYDIVE_OLLAMA_VISION_MODEL": "custom-vl:latest"}):
                self.assertEqual(
                    brain.select_ollama_model(models, needs_vision=True),
                    "custom-vl:latest",
                )

    def test_plan_with_brain_cloud_opt_in_only(self) -> None:
        with (
            mock.patch.dict(os.environ, {}, clear=False),
            mock.patch("skydive.brain._try_ollama", return_value=None) as mock_ollama,
            mock.patch("skydive.brain._try_lmstudio", return_value=None) as mock_lmstudio,
            mock.patch("skydive.brain._try_gemini", return_value={"source": "brain:gemini", "model": "g", "thought": "", "reply": "ok", "steps": []}) as mock_gemini,
            mock.patch("skydive.brain._try_openai", return_value=None) as mock_openai,
            mock.patch("skydive.brain._try_anthropic", return_value=None) as mock_anthropic,
        ):
            os.environ.pop("TTO_SKYDIVE_ALLOW_CLOUD", None)

            # Explicit allow_cloud=False never invokes cloud providers
            res_false = brain.plan_with_brain("hello", {}, allow_cloud=False)
            self.assertIsNone(res_false)
            mock_ollama.assert_called_once()
            mock_lmstudio.assert_called_once()
            mock_gemini.assert_not_called()
            mock_openai.assert_not_called()
            mock_anthropic.assert_not_called()

            # Default (env unset) also never invokes cloud providers
            res_default = brain.plan_with_brain("hello", {})
            self.assertIsNone(res_default)
            mock_gemini.assert_not_called()
            mock_openai.assert_not_called()
            mock_anthropic.assert_not_called()

            # Explicit allow_cloud=True falls back to cloud when local returns None
            res_true = brain.plan_with_brain("hello", {}, allow_cloud=True)
            self.assertIsNotNone(res_true)
            self.assertEqual(res_true["source"], "brain:gemini")
            mock_gemini.assert_called_once()

    def test_lmstudio_loaded_chat_models_and_try_lmstudio(self) -> None:
        payload = {
            "data": [
                {"id": "qwen3.5-9b-instruct", "state": "not-loaded", "type": "llm"},
                {"id": "text-embedding-nomic", "state": "loaded", "type": "embeddings"},
                {"id": "gemma-4-9b-it", "state": "loaded", "type": "llm"},
                {"id": "qwen2.5-coder-7b", "state": "loaded", "compatibility_type": "gguf"},
                {"id": "qwen3.5-9b-chat", "state": "loaded", "type": "llm"},
            ]
        }
        models = brain.lmstudio_loaded_chat_models(payload)
        self.assertEqual(models, ["gemma-4-9b-it", "qwen2.5-coder-7b", "qwen3.5-9b-chat"])
        self.assertEqual(brain.select_lmstudio_model(models), "qwen3.5-9b-chat")

        llm_reply = {
            "choices": [
                {
                    "message": {
                        "content": json.dumps({
                            "thought": "Local LM Studio reply.",
                            "reply": "LM Studio online.",
                            "steps": [],
                        })
                    }
                }
            ]
        }
        with (
            mock.patch.dict(os.environ, {}, clear=False),
            mock.patch("skydive.brain._http_get_json", return_value=payload),
            mock.patch("skydive.brain._http_post_json", return_value=llm_reply) as mock_post,
        ):
            os.environ.pop("TTO_SKYDIVE_LMSTUDIO_MODEL", None)
            res = brain._try_lmstudio("what is on my screen?", {"active_workspace": "tto"}, 5.0)
        self.assertIsNotNone(res)
        self.assertEqual(res["source"], "brain:lmstudio")
        self.assertEqual(res["model"], "qwen3.5-9b-chat")
        self.assertEqual(res["reply"], "LM Studio online.")
        self.assertEqual(mock_post.call_args[0][1]["model"], "qwen3.5-9b-chat")

    def test_get_local_brain_status_no_key_leak(self) -> None:
        fake_tags = {"models": [{"name": "qwen3.5:9b-mlx"}, {"name": "llama3.2-vision:latest"}]}
        fake_lm = {"data": [{"id": "gemma-4-9b", "state": "loaded", "type": "llm"}]}

        def fake_get(url: str, timeout_s: float, *, no_proxy: bool = False):
            if url.endswith("/api/tags"):
                return fake_tags
            if url.endswith("/api/v0/models"):
                return fake_lm
            return None

        secret = "sk-SUPER-SECRET-NEVER-LEAK"
        with (
            mock.patch.dict(os.environ, {"GEMINI_API_KEY": secret, "TTO_SKYDIVE_ALLOW_CLOUD": "0"}, clear=False),
            mock.patch("skydive.brain._http_get_json", side_effect=fake_get),
        ):
            status = brain.get_local_brain_status()

        self.assertTrue(status["ollama_running"])
        self.assertEqual(status["selected_text_model"], "qwen3.5:9b-mlx")
        self.assertEqual(status["selected_vision_model"], "llama3.2-vision:latest")
        self.assertTrue(status["lmstudio_running"])
        self.assertEqual(status["selected_lmstudio_model"], "gemma-4-9b")
        self.assertFalse(status["allow_cloud_default"])
        self.assertIn("gemini", status["cloud_providers_configured"])
        self.assertNotIn(secret, json.dumps(status))

    def test_compact_context_resolves_string_focused_terminal_last_lines(self) -> None:
        ctx = {
            "active_workspace_name": "tto-golden",
            "focused_terminal": "t-1-mybchw2t",
            "panes": [
                {
                    "paneId": "p1",
                    "tty": "t-1-mybchw2t",
                    "label": "Antigravity · 1",
                    "cli": "antigravity",
                    "busy": False,
                    "lastLines": [
                        "13. Avatar Image Upload Hardening & Public Slip Token Design",
                        "Remediation: Re-encode uploaded avatars through GD/Imagick.",
                    ],
                }
            ],
        }
        prompt = brain.build_user_prompt("do those changes accordingly", ctx)
        self.assertIn("Avatar Image Upload Hardening", prompt)
        self.assertIn("Re-encode uploaded avatars", prompt)
        self.assertTrue(brain._has_rich_terminal_text(ctx))

    def test_unwrap_multi_clause_screen_meta_instruction(self) -> None:
        utterance = (
            "send in that above terminal which you see in the screen and send the prompt "
            "as though the changes accordingly and make sure that you do not make any mistakes."
        )
        extracted, was_meta = brain.unwrap_meta_prompt(utterance)
        self.assertTrue(was_meta)
        if extracted is not None:
            self.assertNotIn("above terminal", extracted.lower())
            self.assertNotIn("which you see", extracted.lower())

        # Offline fallback must never paste raw meta-speech into the CLI
        with tempfile.TemporaryDirectory() as tmp_dir:
            res = planner.plan_voice_command(
                utterance,
                context={
                    "focused_terminal": "t-1",
                    "panes": [{"paneId": "p1", "tty": "t-1", "label": "Antigravity", "cli": "antigravity"}],
                },
                allow_ollama=False,
                db_path=Path(tmp_dir) / "skills.sqlite",
            )
            for step in res.get("steps") or []:
                if step.get("action") == "pane.sendCommand":
                    cmd = str(step.get("args", {}).get("command") or "").lower()
                    self.assertNotIn("above terminal", cmd)
                    self.assertNotIn("which you see", cmd)

    def test_explicit_meta_wrapped_prompt_transfers_verbatim_deterministically(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            res = planner.plan_voice_command(
                "send in the active terminal that check the UI of the whole project and give me a report accordingly",
                context={
                    "focused_terminal": "t-1",
                    "panes": [{"paneId": "p1", "tty": "t-1", "label": "Antigravity", "cli": "antigravity", "category": "agent"}],
                },
                allow_ollama=False,
                db_path=Path(tmp_dir) / "skills.sqlite",
            )
            self.assertEqual(res["source"], "deterministic_unwrap")
            send_steps = [s for s in res["steps"] if s["action"] == "pane.sendCommand"]
            self.assertEqual(len(send_steps), 1)
            self.assertEqual(
                send_steps[0]["args"]["command"],
                "Check the UI of the whole project and give me a report accordingly",
            )
            self.assertTrue(send_steps[0]["args"]["submit"])

    def test_long_session_prompt_transfers_verbatim_directly_to_active_cli(self) -> None:
        long_prompt = (
            "I need you to actually use reverse engineering anything repository, which is in the GitHub "
            "and check that repository, use that repository and check the ghost paper repository as well, "
            "which is a voice to text tool and check how the models operate, check how the architecture "
            "is built in the ghost paper and compare to my system or architecture and accordingly make "
            "the plan using your subagents and do end to end"
        )
        with tempfile.TemporaryDirectory() as tmp_dir:
            with mock.patch("skydive.brain.plan_with_brain") as mock_brain:
                res = planner.plan_voice_command(
                    long_prompt,
                    context={
                        "focused_terminal": "t-8",
                        "panes": [
                            {
                                "paneId": "p1",
                                "tty": "t-8",
                                "label": "Antigravity · 1",
                                "cli": "antigravity",
                                "category": "agent",
                            }
                        ],
                    },
                    allow_ollama=True,
                    db_path=Path(tmp_dir) / "skills.sqlite",
                )
                mock_brain.assert_not_called()
                self.assertEqual(res["source"], "direct_long_prompt")
                send_steps = [s for s in res["steps"] if s["action"] == "pane.sendCommand"]
                self.assertEqual(len(send_steps), 1)
                self.assertEqual(send_steps[0]["args"]["command"], long_prompt)
                self.assertTrue(send_steps[0]["args"]["submit"])


class TestWhisperLocalLanguageLock(unittest.TestCase):
    def test_resolve_language_and_default_prompt(self) -> None:
        from remote import whisper_local

        old_lang = os.environ.pop("TTO_STT_LANGUAGE", None)
        try:
            self.assertEqual(whisper_local.DEFAULT_STT_LANGUAGE, "en")
            self.assertEqual(whisper_local._resolve_language(), "en")
            self.assertIsNone(whisper_local._resolve_language("auto"))
            self.assertIsNone(whisper_local._resolve_language(""))
            self.assertEqual(whisper_local._resolve_language("fr"), "fr")
            os.environ["TTO_STT_LANGUAGE"] = "auto"
            self.assertIsNone(whisper_local._resolve_language())
            self.assertEqual(whisper_local._resolve_language("en"), "en")
            self.assertIn("Hey Task Orchestrator", whisper_local.DEFAULT_STT_PROMPT)
        finally:
            if old_lang is None:
                os.environ.pop("TTO_STT_LANGUAGE", None)
            else:
                os.environ["TTO_STT_LANGUAGE"] = old_lang


class TestSkydiveRouter(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._old_env = {
            "SKYDIVE_AUDIT_PATH": os.environ.get("SKYDIVE_AUDIT_PATH"),
            "SKYDIVE_SKILLS_DB": os.environ.get("SKYDIVE_SKILLS_DB"),
            "SKYDIVE_WAKE_DIR": os.environ.get("SKYDIVE_WAKE_DIR"),
        }
        os.environ["SKYDIVE_AUDIT_PATH"] = str(Path(self._tmp.name) / "audit.jsonl")
        os.environ["SKYDIVE_SKILLS_DB"] = str(Path(self._tmp.name) / "skills.sqlite")
        os.environ["SKYDIVE_WAKE_DIR"] = str(Path(self._tmp.name) / "wake_models")

    def tearDown(self) -> None:
        for k, v in self._old_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self._tmp.cleanup()

    def test_router_endpoints(self) -> None:
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from routers.skydive import router

        app = FastAPI()
        app.include_router(router)
        client = TestClient(app)

        res = client.get("/api/skydive/status")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.json()["ok"])
        self.assertEqual(res.json()["skills_count"], 3)
        self.assertIn("brain", res.json())
        self.assertIn("ollama_running", res.json()["brain"])
        self.assertIn("lmstudio_running", res.json()["brain"])
        self.assertIn("allow_cloud_default", res.json()["brain"])

        res = client.post(
            "/api/skydive/plan",
            json={"transcript": "open settings", "allow_ollama": False, "allow_cloud": False},
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["steps"][0]["action"], "view.navigate")

        res = client.get("/api/skydive/audit?limit=10")
        self.assertEqual(res.status_code, 200)
        self.assertGreaterEqual(res.json()["count"], 1)

    def test_plan_endpoint_honors_persisted_config_and_preferred_model(self) -> None:
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from routers.skydive import router

        cfg_path = Path(self._tmp.name) / "skydive_config.json"
        with mock.patch.dict(os.environ, {"SKYDIVE_CONFIG_PATH": str(cfg_path)}, clear=False):
            app = FastAPI()
            app.include_router(router)
            client = TestClient(app)

            save_res = client.post(
                "/api/skydive/config",
                json={
                    "allow_cloud_fallback": True,
                    "brain_model": "qwen3.5:14b",
                    "brain_runtime": "ollama",
                },
            )
            self.assertEqual(save_res.status_code, 200)
            self.assertTrue(save_res.json()["config"]["allow_cloud_fallback"])
            self.assertEqual(save_res.json()["config"]["brain_model"], "qwen3.5:14b")
            self.assertEqual(save_res.json()["config"]["brain_runtime"], "ollama")

            with mock.patch(
                "skydive.planner.plan_voice_command",
                return_value={"ok": True, "source": "brain:ollama", "steps": [], "reply": "ok"},
            ) as mock_plan:
                res = client.post("/api/skydive/plan", json={"transcript": "hello world"})
                self.assertEqual(res.status_code, 200)
                _, kwargs = mock_plan.call_args
                self.assertTrue(kwargs["allow_cloud"])
                self.assertEqual(kwargs["preferred_model"], "qwen3.5:14b")
                self.assertEqual(kwargs["preferred_runtime"], "ollama")

                # Request-level overrides take precedence over persisted config
                res2 = client.post(
                    "/api/skydive/plan",
                    json={
                        "transcript": "hello world",
                        "allow_cloud": False,
                        "preferred_model": "gemini-2.5-flash",
                        "preferred_runtime": "gemini",
                    },
                )
                self.assertEqual(res2.status_code, 200)
                _, kwargs2 = mock_plan.call_args
                self.assertFalse(kwargs2["allow_cloud"])
                self.assertEqual(kwargs2["preferred_model"], "gemini-2.5-flash")
                self.assertEqual(kwargs2["preferred_runtime"], "gemini")


if __name__ == "__main__":
    unittest.main()
