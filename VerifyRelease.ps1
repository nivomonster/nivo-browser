param([Version] $PreviousVersion = '2.8.4')

$ErrorActionPreference = 'Stop'

$build = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'build')).Path
$workspace = Split-Path (Split-Path $PSScriptRoot)
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source\package.json') -Raw | ConvertFrom-Json).version
$releaseName = $version -replace '\.0$', ''
$previousName = $PreviousVersion.ToString() -replace '\.0$', ''
$test = [IO.Path]::GetFullPath((Join-Path $build ("installer-test-$releaseName-" + [Guid]::NewGuid().ToString('N'))))
if (!$test.StartsWith($build + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'The test path is outside the build directory.' }
$target = Join-Path $test 'Programs\NivoBrowser'
$archive = Join-Path $build "Nivo-$releaseName-Portable.zip"
$setup = Join-Path $build "Nivo-$releaseName-Setup.exe"
$legacySetup = Join-Path $workspace "outputs\Nivo-$previousName-Setup.exe"
$flags = [Reflection.BindingFlags]'NonPublic,Static'

& 'C:\Program Files\7-Zip\7z.exe' t -bso0 -bsp0 $archive
if ($LASTEXITCODE -ne 0) { throw 'The portable ZIP failed its integrity test.' }
$assembly = [Reflection.Assembly]::LoadFile($setup)
if ($assembly.GetName().Version.ToString() -ne "$version.0" -or
    (Get-Item -LiteralPath $setup).VersionInfo.FileVersion -ne "$version.0") {
    throw "The installer metadata does not match version $version."
}
$embedded = $assembly.GetManifestResourceStream('nivo.payload.zip')
try {
    if ((Get-FileHash -InputStream $embedded).Hash -ne (Get-FileHash -LiteralPath $archive).Hash) {
        throw 'The installer and the portable archive contain different payloads.'
    }
}
finally { $embedded.Dispose() }
$markup = $assembly.GetManifestResourceStream('nivo.setup-window.xaml')
if (!$markup) { throw 'The installer is missing its setup interface.' }
try {
    if ((Get-FileHash -InputStream $markup).Hash -ne (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'SetupWindow.xaml')).Hash) {
        throw 'The installer contains outdated setup markup.'
    }
}
finally { $markup.Dispose() }

$legacy = [Reflection.Assembly]::LoadFile($legacySetup).GetType('Setup')
$legacy.GetMethod('InstallInto', $flags).Invoke($null, [object[]]@($target.PSObject.BaseObject, $null))
$marker = Join-Path $target '.nivo-install'
if ((Get-Content -LiteralPath $marker -Raw) -ne $PreviousVersion.ToString()) { throw "Staging Nivo $PreviousVersion for the upgrade test failed." }
$installer = $assembly.GetType('Setup')
$upgrade = $installer.GetMethod('InstallUpdateInto', $flags)
if (!$upgrade.Invoke($null, [object[]]@($target.PSObject.BaseObject))) { throw 'The unattended upgrade was rejected.' }
if ((Get-Content -LiteralPath $marker -Raw) -ne $version) { throw "The upgrade did not register version $version." }
if ($upgrade.Invoke($null, [object[]]@($target.PSObject.BaseObject))) { throw 'The updater accepted the already installed version.' }

$release = Join-Path $build 'release'
$payload = Get-ChildItem -LiteralPath $release -File -Recurse
$contents = Get-ChildItem -LiteralPath $target -Force -File -Recurse | Where-Object FullName -ne $marker
if ($payload.Count -ne $contents.Count) { throw 'The installer extracted an unexpected number of files.' }
foreach ($expected in $payload) {
    $name = $expected.FullName.Substring($release.Length + 1)
    $installed = Join-Path $target $name
    if ((Get-FileHash -LiteralPath $expected.FullName).Hash -ne (Get-FileHash -LiteralPath $installed).Hash) {
        throw "The installed file differs from the release build: $name"
    }
}
foreach ($fixture in @('qa.cjs', 'qa-security.cjs', 'qa-migration.cjs', 'qa-music-memory.cjs', 'qa-key.pem', 'qa-cert.pem', 'qa-cats.event')) {
    if (Test-Path -LiteralPath (Join-Path $target ('resources\app\' + $fixture))) { throw 'The release contains a QA fixture.' }
}

$link = Join-Path $test 'Start Menu\Nivo.lnk'
$browser = Join-Path $target 'Nivo.exe'
$icon = Join-Path $target 'Nivo.ico'
$installer.GetMethod('CreateShortcut', $flags).Invoke($null,
    [object[]]@($link.PSObject.BaseObject, $browser.PSObject.BaseObject, $icon.PSObject.BaseObject))
$shellLink = $installer.GetNestedType('ShellLink', 'NonPublic')
$linkInterface = $installer.GetNestedType('IShellLink', 'NonPublic')
$shortcut = [Activator]::CreateInstance($shellLink, $true)
try {
    [Runtime.InteropServices.ComTypes.IPersistFile].GetMethod('Load').Invoke($shortcut, [object[]]@($link.PSObject.BaseObject, [int]0))
    $targetPath = [Text.StringBuilder]::new(1024)
    $linkInterface.GetMethod('GetPath').Invoke($shortcut, [object[]]@($targetPath, [int]$targetPath.Capacity, [IntPtr]::Zero, [uint32]4))
    if ($targetPath.ToString() -ne $browser) { throw 'The Start menu shortcut does not point to the upgraded Nivo EXE.' }
}
finally { [Runtime.InteropServices.Marshal]::FinalReleaseComObject($shortcut) | Out-Null }

Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'qa.cjs'), (Join-Path $PSScriptRoot 'qa-security.cjs'), (Join-Path $PSScriptRoot 'qa-migration.cjs'), `
    (Join-Path $PSScriptRoot 'qa-music-memory.cjs'), `
    (Join-Path $build 'qa-cert\qa-cert.pem'), (Join-Path $build 'qa-cert\qa-key.pem') -Destination (Join-Path $target 'resources\app') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'deps\exa-cats.event') -Destination (Join-Path $target 'resources\app\qa-cats.event') -Force
Write-Output "Nivo $PreviousVersion to $version upgrade succeeded in the test directory. Verified $($payload.Count) files, the portable archive and the Start menu shortcut."
Write-Output $test
