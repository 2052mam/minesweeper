# Minesweeper — Modern Web Edition

> A full-stack Minesweeper implementation with a Flask/Python backend, vanilla JS frontend,
> AJAX polling for state sync, and a modern 3D/glassmorphic UI with mobile-first
> touch controls (pinch-zoom, pan, long-press-to-flag).

This document is written to give a complete technical picture of the codebase —
architecture, data contracts, algorithms, and design decisions — so that any
developer or AI assistant can understand, extend, or debug the project without
needing to read every line of source code first.

---

## 1. Tech Stack

| Layer          | Technology                                      |
|----------------|--------------------------------------------------|
| Backend        | Python 3, Flask (server-rendered HTML + JSON API) |
| Session state  | Flask `session` (cookie) + in-memory dict on server |
| Frontend       | Vanilla JavaScript (no framework), HTML5, CSS3   |
| Data transport | `fetch()` + AJAX polling (1s interval) — **not WebSockets** |
| Styling        | Custom CSS (Glassmorphism + Neumorphism hybrid, CSS variables, CSS Grid) |
| Fonts          | Google Fonts: `Poppins` (UI text), `Orbitron` (numbers/title) |
| Audio          | Web Audio API (procedurally generated tones, no audio files) |
| Persistence    | None (in-memory only — game state resets on server restart) |

No build tools, bundlers, or npm packages are used. Everything is served as
static files via Flask's `static/` and `templates/` folders.

---

## 2. Project Structure
minesweeper/
├── app.py # Flask app: routes + game logic (MinesweeperGame class)
├── templates/
│ └── index.html # Single-page UI markup
└── static/
├── css/
│ └── style.css # All styling, animations, responsive rules
└── js/
└── game.js # All client logic: rendering, API calls, zoom/pan, audio


There is exactly **one HTML page** (`index.html`). The game is a single-page
app that never navigates — all game actions go through JSON API calls.

---

## 3. Backend Architecture (`app.py`)

### 3.1 Session & Game Storage Model

- Each browser gets a random 16-char `game_id` stored in the Flask `session` cookie.
- The actual game object lives in a **server-side global dict**: `games[game_id] = MinesweeperGame(...)`.
- This means: **state is NOT stored client-side** (except for a client-side mirror
  used for rendering). The client always trusts the server's JSON response as
  ground truth.
- ⚠️ Limitation: `games` dict is in-memory and single-process. Restarting the
  Flask server or scaling to multiple workers/processes will break active
  sessions (no Redis/DB backing). Fine for demo/single-instance use.

### 3.2 `MinesweeperGame` Class — Core Engine

State held per game instance:
```python
self.rows, self.cols, self.mine_count   # board dimensions
self.board            # 2D int array: -1 = mine, 0-8 = adjacent mine count
self.revealed         # 2D bool array
self.flagged          # 2D bool array
self.mines            # set of (row, col) tuples
self.game_over, self.won
self.first_click      # bool — mines not placed until first reveal
self.start_time, self.end_time
self.flags_placed     # counter