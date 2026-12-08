# From 1 to ∞
## A Task Orchestrator spec ad, built entirely in code
### THE PROMPT · 21 s · 16:9 + 9:16 · 60 fps

> Spec ad, not affiliated with any AI tool vendor. Task Orchestrator and its logo are trademarks of their respective owners.

---

## How to use it

Paste the prompt below into Claude Code (or any coding agent that can run Python) in an empty project folder.
Fill in the `[brackets]`. Work in phases and approve each one before the next: **brief → assets → voice → first preview → fixes → final formats**. Everything on screen is rendered by code: no AI video generation.

---

## What you need

- **Python 3** with `numpy`, `Pillow` and `OpenCV`, plus `ffmpeg`. SF Pro Display and SF Pro Mono (free from Apple).
- An **ElevenLabs** account for the voice-over.
- An **SFX library** of your own (whooshes, keyboard chatter, terminal pings, digital swipes, impact hits, UI lock sounds).
- Optional: **DaVinci Resolve** for a layered, editable project at the end.

---

## The prompt

### GOAL

Make a spec ad for Task Orchestrator, built entirely in code (a Python 2.5D renderer with numpy / Pillow / OpenCV), 19.2 s + a 2 s end card, 60 fps, in 16:9 (1920×1080) and a real 9:16 re-layout (1080×1920, not a crop: bigger terminal grid, tighter card fan, type re-wrapped). One continuous shot, zero hard cuts. Premium, readable on a phone.

---

### IDEA

**"From 1 to ∞."** Task Orchestrator's core idea is a single command that fans out into infinite parallel agents. Make it one continuous **electric cyan line of light** that does every job: it slams in under the wordmark, becomes the terminal grid's active focus rail, the dispatch pulse that fires tasks to agents, the route threads connecting agent to agent through a 3D developer city, the notification arc that lands on the floating notch, the arc that runs from `1` to `∞` under the tagline, and finally slots back into the logo on the last hit.

---

### LOOK

A **near-black stage** (`#090A0C`) with a dim, cold electric-blue glow that drifts and breathes, a faint deep-space corner (`#0F1620`), fine scan-line grain. One accent: **Task Orchestrator cyan** `#00D2FF` (the line, at most one word per line). The app in dark mode rebuilt by eye: background `#0F1111`, terminal cards `#1A1D21`, active agent beacon `#22C55E`, dispatch button `#00D2FF`. **SF Pro Display Bold** for headline type, **SF Pro Mono** for all code and terminal text. Heavy motion blur, shallow depth of field, a camera that always drifts, long eases. Dark stage, bright heroes: the terminal grid, the 3D city, the floating notch, and the type are big and well lit.

---

### Beat sheet (seconds, 60 fps)

| Beat | Timecode | What happens |
|------|----------|--------------|
| **S1** | 0.00–1.60 | **The slam.** Frame 0 is already moving: the cyan line rushes at the camera from deep space as a streak of light with electric strands, and **SLAMS** into place under the wordmark at 0.17 (shake, light shards, sub hit). Its light runs `1 → ∞` just under it and reveals the official logo (0.23–0.67). Logo rest. |
| **S2** | 1.60–4.80 | **The grid.** The logo rises away and a light copy peels off. The terminal grid rises and snaps into place on the beat (2.40); the line slots in as the active session's focus rail. `> orchestrate "build auth module"` types itself with live agent-dispatch rows appearing in real time (2.50–3.30). Six terminal cards lift off the grid into real 3D depth, fan out and settle (3.40–4.37); the line traces card 1 and the camera pushes in. |
| **S3** | 4.80–7.20 | **One command.** The agent detail pane lands (task, status `RUNNING`, token count, `FREE · 3 agents idle`). The camera glides to Dispatch, the line becomes its fill, its hot head the leading edge (5.50–5.97). **DISPATCH** (6.03), `"3 agents assigned, running in parallel."` Then the line shoots out and the camera flies through the screen. |
| **S4** | 7.20–10.00 | **The city.** Drop (7.20): the screen becomes the 3D Developer City seen from above, workspace skyscrapers rise, the camera swoops to a 3/4 view. The line draws the agent routes through the city streets to glowing workspace towers (9.60) while a glass card reads `"All agents active"` with a 4-step progress tracker. Dive into defocus. |
| **S5** | 10.00–13.30 | **The notch.** A floating notch widget hovering at desktop level, a live status card materialising. The line runs along the desktop edge, wraps the notch once and lands on its face as the arc (10.83), cooling from light into the printed cyan glyph. The notch docks on the word `"control"` (12.00). An iOS-style notification: `"All tasks complete."` |
| **S6** | 13.30–16.50 | **1 to ∞.** `"Everything in sync."` with the letters filled by terminal screenshots, settling to white, `"sync"` in cyan. It re-forms as `"From 1 to ∞."` and the arc runs from under the `1` to under the `∞`, hooking up like the Task Orchestrator logo glyph (15.20–16.00). |
| **S7** | 16.50–19.20 | **Hero.** A short breath (music out). On the hit (16.80) the arc slots into the official logo glyph and the wordmark reveals `1 → ∞` again. The logo holds alive, a slow light passing beneath it. `"Task Orchestrator."` The logo defocuses and the arc's light becomes a single dot. |
| **S8** | 19.20–21.20 | **End card:** `[your signature]`. Small: `"Spec ad · not affiliated with any AI vendor"`. GitHub link: `github.com/kennethaman0891/tto`. |

---

### VOICE-OVER

ElevenLabs, a **warm, focused male narrator** (developer-confident, never hyped) at natural speed (never sped up), the whole script in one call with short pauses, 2 takes; keep the word-perfect one. Each line placed at its own start time:

| Line | Start Time |
|------|-----------|
| `"Thirty terminals. Zero visibility…"` | 0.50 |
| `"…until now."` | 2.67 |
| `"One command…"` | 5.40 |
| `"and it fans out to every agent."` | 6.60 |
| `"Your entire codebase, alive."` | 11.20 |
| `"Everything in sync…"` | 13.50 |
| `"from 1 to infinity."` | 15.10 |
| `"Task Orchestrator."` | 17.50 |

---

### MUSIC

Original, made in code: **cold, focused, modern, 100 BPM** (one bar = 2.4 s), A minor. Plucked synth leads, sparse pads, soft sub from frame 0; kick, hi-hats and claps from the city drop (7.20); a rise when the notch docks (12.00); a breath before the hero (16.50, only a reversed swell); a full resonant chord and a low hit on 16.80, ringing under the end card.

---

### SOUND

About 90 cues from `[your SFX library]`, every visible move has a sound: the slam, one **keystroke click per typed character** (`> orchestrate`), digital swipes on the terminal cards, a click on dispatch with a small multi-agent chime, **whooshes** on the fly-through and city route, a **dock thud** on `"control"`, a notification pop, a swipe for the `1 → ∞` arc. Nothing but the hero hit within 60 ms of 16.80. Mix: voice about **–16 LUFS**, music always ≥ 12 dB under every word, master **–14 LUFS / –1.25 dBTP**.

---

### BRAND

Official Task Orchestrator logo (dark mode: white wordmark, cyan arc glyph); only move, scale, fade or mask it, never redraw or recolour it, pixel-exact whenever it rests, nothing drawn over it. The light line is your own drawing of a dispatch arc. Fictional terminals and workspace names; unbranded project screenshots from your own machine; never real user data, never other products' logos.

---

### PROCESS

1. Research brand assets, the current app UI, screenshots, SFX.
2. Brief with frame-exact timings.
3. Voice first, then lock the timeline to it.
4. Build in parallel parts (**light + logo + type / terminal grid / 3D city + notch / sound**) that all draw the arc through **ONE shared function**.
5. Preview, contact sheet and a frame-by-frame motion check, one fix round.
6. 9:16, finals, stems and, on request, a layered DaVinci Resolve project.

---

## What made the difference

- **The logo's own idea is the story.** The arc already means `1 → ∞` (one command dispatched to infinite agents), so one line carrying the whole workflow (command → grid → dispatch → city → notch → `1 → ∞`) reads as Task Orchestrator without saying it.

- **One line, one function.** Every scene hands the same light to the next, so 19 s feel like one shot, and drawing it through one shared function keeps it identical everywhere.

- **The hook is one big slam on the first beat**, readable in a fraction of a second, not a burst of effects.

- **Make objects real**: glowing PTY terminal cards with live token counters, a notch widget with actual status beacons, real typing autocomplete into the orchestrator prompt. Flat rectangles and placeholder bars read as fake instantly.

- **Check it frame by frame and on a phone before anyone sees it**: hand-overs, pops, stepped motion blur, clipped text in 9:16.

---

> Spec work for portfolio purposes only. Not affiliated with, sponsored or endorsed by any AI tool vendor.
