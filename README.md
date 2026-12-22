# Symbol Slide

A sliding symbol puzzle game with a pure static web UI (HTML/CSS/JS) and a Python BFS/A* solver, level generator, and test suite.

## Play Locally (Static Web UI)

No backend server, Flask/FastAPI, or build step is required. Serve the repository root as static files:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

All game logic, level loading (`./levels.json`), and optimal hint computation (`solver-client.js`) run directly in the browser, with progress saved in `localStorage`.

### Controls

- **Drag** a tile, **click** a lane, or press **Arrows / WASD** to slide.
- **1–6 / Tab** to select a tile.
- **Z** undo · **R** reset · **H** hint.

## Deploy to Vercel

This repository is configured as a pure static site via `vercel.json` and `.vercelignore` (which excludes Python tooling, tests, and docs from the deployed bundle):

- Framework Preset: **Other** (`framework: null` in `vercel.json`)
- Build Command: *(none)*
- Output Directory: `.` (repository root)

Published static files: `index.html`, `styles.css`, `solver-client.js`, `func.js`, and `levels.json`.

## Local Python Solver & Tests

The original Python engine (`solver.py`), campaign data (`levels.json`), and automated test suite (`tests/test_solver.py`) are preserved intact.

Run the test suite (validates sliding rules, BFS optimality, heuristic equivalence, procedural generation, and verifies all levels in `levels.json`):

```bash
python -m unittest discover -s tests -v
```

Syntax-check Python modules:

```bash
python -m py_compile solver.py server.py tests/test_solver.py
```

## Optional FastMCP Tooling Server

`server.py` exposes FastMCP tools for validating, solving, generating, and saving levels to `levels.json`. It requires `fastmcp` to be installed in your Python environment:

```bash
python server.py
```

By default it listens on `localhost:8000` at `/mcp`. Override with `MCP_HOST` and `MCP_PORT` environment variables if needed.
