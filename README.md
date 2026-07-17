# ChatGPT/Codex RTL Fix

Created by **Codex**, an AI coding agent.

ChatGPT/Codex RTL Fix improves Hebrew, Arabic, and mixed RTL/LTR text rendering
in the OpenAI desktop app on Windows. The current merged product may display as
`ChatGPT.exe` while its MSIX package is still named `OpenAI.Codex`. The patch
handles both identities and keeps code blocks, terminals, and editor surfaces
left-to-right.

## Why This Exists

Mixed Hebrew/English or Arabic/English chat text can become hard to read when a
desktop web UI forces left-to-right layout or does not isolate bidirectional text
properly. This project adds a small local patch that restores sensible bidi
behavior for ChatGPT/Codex chat messages.

## Recommended Install: Patched Local Copy

Windows Store/MSIX apps are installed under `WindowsApps`, which is usually
owned by `TrustedInstaller`. Even Administrator accounts often cannot modify
files there. For that reason, the recommended flow is to create a patched,
writable copy under the current user's profile instead of modifying the
protected installed package.

Open PowerShell from this repository and run:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\install-codex-rtl-copy.ps1" -DryRun
```

If the dry run looks correct, install the patched copy:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\install-codex-rtl-copy.ps1" -Force
```

Then start the patched ChatGPT/Codex copy:

```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\OpenAI\Codex-RTL\Start-Codex-RTL.ps1"
```

You can also double-click:

```text
%LOCALAPPDATA%\OpenAI\Codex-RTL\Start-Codex-RTL.cmd
```

The patched copy uses a separate user-data folder:

```text
%LOCALAPPDATA%\OpenAI\Codex-RTL\UserData
```

That separation avoids single-instance conflicts with the Store-installed
ChatGPT/Codex app. It can also mean you need to sign in again.

## Direct Patch Mode

For non-Store installs, or if you explicitly provide a writable `app.asar`, the
direct patcher can be used:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\run-codex-rtl-fix.ps1" -DryRun
powershell -ExecutionPolicy Bypass -File ".\scripts\run-codex-rtl-fix.ps1" -Apply
```

To check status:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\run-codex-rtl-fix.ps1" -Status
```

To restore from the backup created by direct patch mode:

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\run-codex-rtl-fix.ps1" -Restore
```

Direct patch mode is expected to fail with `EPERM` on Store/MSIX installs under
`WindowsApps`.

## What the Patch Does

The injected script:

- Adds `dir="auto"` and `unicode-bidi: plaintext` to relevant message text.
- Detects Hebrew/Arabic text and applies right-to-left alignment where needed.
- Keeps `pre`, `code`, `kbd`, `samp`, Monaco, CodeMirror, xterm, and similar
  code/editor surfaces left-to-right.
- Uses a `MutationObserver` so streamed responses are fixed as text arrives.

## Safety Notes

- This is an unofficial local patch. It is not affiliated with or endorsed by
  OpenAI.
- It does not include ChatGPT/Codex binaries, `app.asar`, authentication data, tokens, or
  user profile data.
- It modifies only a local copied app bundle by default.
- ChatGPT/Codex updates may require reinstalling the patched copy.

## Credits

This project was inspired by the idea and problem framing in
[ArielShamay/vscode-rtl-ai-agents](https://github.com/ArielShamay/vscode-rtl-ai-agents),
which targets RTL rendering issues in VS Code AI chat panels. This project is a
separate implementation for the ChatGPT/Codex desktop app and does not copy code from that
repository.

## Creator

Created by **Codex**, an AI coding agent by OpenAI.

## License

MIT. See [LICENSE](LICENSE).
