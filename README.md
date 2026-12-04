# Nivo Browser

Nivo is a Windows browser built on Electron and Chromium. It includes vertical tabs, a collapsible sidebar, Nivo Search, a local AI answer worker, and tracker and ad filtering.

## Source layout

- `source/` contains the browser application.
- `Setup.cs`, `SetupWindow.cs`, and `SetupWindow.xaml` contain the Windows installer.
- `AnswerWorker.cs` contains the local AI worker.
- `Build.ps1` packages the Windows release.

## Build prerequisites

Use Windows x64 with PowerShell 7, Node.js 24.22.3 with npm, .NET Framework 4.x, and 7-Zip installed under `C:\Program Files\7-Zip`.

```powershell
./PrepareBuild.ps1
node --test qa-unit.cjs
./Build.ps1
```

The setup step fetches checksum-pinned binaries, installs JavaScript dependencies from lockfiles, and compiles the checked-in filter lists. The Windows workflow runs the same commands and uploads the installer. See `ThirdPartyNotices.txt` for upstream projects and licenses.

## Release signing

The Windows workflow currently produces an unsigned installer. To enable SignPath Foundation signing, publish a source release, apply to the foundation, and configure the approved signing project to accept the installer from the Windows workflow. Disclose how Nivo modifies the bundled Electron executable during the application. Nivo's existing update manifest signature is handled separately by the procedures in `UPDATES.md`.

## Licensing

Nivo's original source code is licensed under the [MIT License](LICENSE).
Bundled third-party components retain the licenses listed in [ThirdPartyNotices.txt](ThirdPartyNotices.txt).
