# Changelog

## 0.1.0 - 2026-07-17

Initial public stable release.

- Supports the merged ChatGPT/Codex Windows desktop package.
- Detects both `ChatGPT.exe` and legacy `Codex.exe` layouts.
- Creates a writable local copy instead of modifying the protected MSIX package.
- Applies bidi-safe rendering for Hebrew, Arabic, and mixed RTL/LTR chat text.
- Keeps code, terminal, and editor surfaces left-to-right.
- Credits the original RTL problem inspiration in `NOTICE.md`.
