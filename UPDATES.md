# Nivo Windows updates

The installed Windows build checks `https://nivo.monster/updates/windows-x64/latest.json` after startup and periodically during long sessions. It downloads a newer signed installer in the background and runs it when the browser closes. Portable builds update by replacing their extracted program files manually.

## Publishing a release

1. Use the same Windows account that initialized the release key. Keep `build/nivo-release-signing-key.dpapi` private. The public key in `source/update-key.pem` is included in the application. The signing key is required to deliver updates to browsers that already trust this public key.
2. Build and verify the new release with `Build.ps1` and `VerifyRelease.ps1 -PreviousVersion <installed-version>`.
3. Run `SignRelease.ps1` using PowerShell 7. It creates `build/updates/windows-x64/latest.json` for the installer built with that version.
4. Publish the exact signed installer at `https://nivo.monster/updates/windows-x64/Nivo-<version>-Setup.exe`. Publish the signed manifest last. Serve both paths over HTTPS with status 200, without redirects. Keep the manifest cache lifetime short.

The updater verifies the signed version, package length, SHA-256 digest and expiration. It uses a session separate from browsing and downloads directly to disk. The installer stages the files before swapping the program directory. The browser profile is stored separately.
