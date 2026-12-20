# Desktop Transparency (Windows Acrylic)

Branch: `feat/desktop-transparency`
Forecast: ~320 authored changed lines across 2 tasks (T1: window/settings/Tauri plumbing, T2: Appearance UI switch, CSS glass tokens & Mini-Player opaque enforcement). Delivery strategy: `ask-on-risk`.

## Specs

- **S1**: Desktop-only transparency mode with Windows Acrylic blur (`Effect.Acrylic` via Tauri v2 `setEffects` / `clearEffects`), toggled by an orthogonal switch in Settings → Appearance (not a new theme). Hidden/unavailable on Web SPA (`windowState.isSupported === false`).
- **S2**: Window configured for transparency at creation in `src-tauri/tauri.conf.json` (`"transparent": true`, `"shadow": true`) and capability `"core:window:allow-set-effects"` granted in `src-tauri/capabilities/default.json`. No new Rust crates or `Cargo.lock` changes.
- **S3**: Persisted boolean preference `windowTransparencyEnabled` (default `false`) in `UserSettings` / `LocalSettingsStorage`, backward-compatible with existing stored envelopes.
- **S4**: Mini-Player is NEVER transparent at any time: entering Mini-Player clears the native window effect and removes `data-transparency` (keeping Mini-Player 100% opaque); restoring the main window reapplies Acrylic and `data-transparency` if the switch is enabled.
- **S5**: Translucent CSS tokens under `[data-transparency='true']` in `src/app.css` adapt to the active Rosé Pine theme (`dark`, `dawn`, `oled`), keep legible contrast, make root/titlebar/surfaces translucent so DWM Acrylic shows through, and avoid stacking heavy CSS `backdrop-blur` on top of native DWM blur.
- **S6**: On Windows 10 (`major == 10 && build < 22000`), disable native DWM shadow (`window.set_shadow(false)`) on the `main` window during Tauri setup in `src-tauri/src/lib.rs` to prevent the ~7px non-client Acrylic border strips on left/right/bottom, while keeping `"shadow": true` in `src-tauri/tauri.conf.json` so Windows 11 (`build >= 22000`) keeps native rounded corners and shadow. No new Rust crates or `Cargo.toml`/`Cargo.lock` changes.

## Tasks

- [x] **T1** (S1, S2, S3, S4) | Route: delegated (`gentle-ai-worker`, full delegation mode) | Commit: `f1d3c6a` (370 authored lines; `Risk: item 3` — independent verifier PASS: 97 unit files / 1739 tests, 0 check errors) — Extend `UserSettings` & `LocalSettingsStorage`, extend `IWindowShell` + adapters (`TauriWindowShell`, `WebWindowShell`, `FakeWindowShell`) + `WindowState` (including Mini-Player auto-clear/reapply), and update `src-tauri/tauri.conf.json` & `src-tauri/capabilities/default.json` with unit tests.
- [x] **T2** (S1, S4, S5) | Route: delegated (`gentle-ai-worker`, full delegation mode) | Commit: `554f008` (282 authored lines; `Risk: none` for CSS/UI, desktop visual render verified manually on Windows 10) — Add desktop-only Transparency switch to `appearance-panel.svelte`, sync `document.documentElement.dataset.transparency` (off in Mini-Player), add `[data-transparency='true']` CSS glass tokens in `src/app.css` + surface adjustments (`title-bar.svelte`, `header.svelte`), with component/browser tests.
- [x] **T3** (S6) | Route: delegated (`gentle-ai-worker`, full delegation mode) | Commit: `987f07a` (71 authored lines; `Risk: item 6` — Rust compilation/artifact verified by `desktop-ci.yml`) — Detect Windows 10 (build < 22000 via `ntdll` `RtlGetVersion`) in `src-tauri/src/lib.rs` setup and call `window.set_shadow(false)` on `main` only on Windows 10, keeping `"shadow": true` for Windows 11.

## Delivery Slices

Total authored changed lines on `feat/desktop-transparency` vs `main`: 652 lines (past ~400-line slice heuristic; delivery strategy `ask-on-risk` applies when publishing):

- Slice 1: `f1d3c6a` (370 lines) — T1 port, storage, Tauri adapter/config & WindowState
- Slice 2: `554f008` (282 lines) — T2 Appearance switch, CSS alpha tokens & Mini-Player wiring

## Log

- **L1** (user): "¿Es posible tener un modo 'transparency' que haga la app con glassmorfismo tipo blur? Ya sea agregando un tema especial o un switch aparte. Investigá."
- **L2** (user): "Me interesa en desktop"
- **L3** (user): "Uso windows 10, así que supongo que acrylic será. Te pregunto: 'Acrylic' es el blur de transparencia nativo de Windows 10? Porque si es ese mejor, porque eso quiero. Respecto al mini-player, ¿se puede hacer que este no sea transparente en ningún momento?"
- **L4** (user): "Me encantó!" (approved implementing desktop-only switch in Appearance using Acrylic, automatically disabled in Mini-Player).
- **L5** (user): Reported ~7px translucent Acrylic strips on left/right/bottom on Windows 10; asked about Windows 11 impact; approved conditional `set_shadow(false)` on Windows 10 in `src-tauri/src/lib.rs` and pushing to PR #262.
