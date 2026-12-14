param([switch] $QA, [switch] $WebsiteInstaller)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'source'
$metadata = Get-Content -LiteralPath (Join-Path $source 'package.json') -Raw | ConvertFrom-Json
$version = $metadata.version
$displayVersion = if ($metadata.displayVersion) { $metadata.displayVersion } else { $version }
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'The Nivo release version must contain three numeric components.' }
$releaseName = $version -replace '\.0$', ''
$dependencies = Join-Path $PSScriptRoot 'deps'
$runtime = Join-Path $dependencies 'electron-45.7.0'
$brand = Join-Path $PSScriptRoot 'assets'
$build = Join-Path $PSScriptRoot 'build'
$program = Join-Path $build $(if ($QA) { 'qa' } else { 'release' })
$app = Join-Path $program 'resources\app'
$aiBundle = Join-Path $dependencies 'ai\bundle'
$ai = Join-Path $program 'resources\ai'
$normalIcon = Join-Path $brand 'Nivo.ico'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$manifest = Join-Path $brand 'Nivo.manifest'
$archive = Join-Path $build "Nivo-$releaseName-Portable.zip"
$installer = Join-Path $build $(if ($WebsiteInstaller) { "Nivo-$releaseName-Website-Setup.exe" } else { "Nivo-$releaseName-Setup.exe" })
$remove = Join-Path $build 'Uninstall-Nivo.exe'

New-Item -ItemType Directory -Path $program, $app, $ai, (Join-Path $program 'locales') -Force | Out-Null
foreach ($item in (Get-ChildItem -LiteralPath $runtime -File)) {
    if ($item.Name -eq 'electron.exe') {
        Copy-Item -LiteralPath $item.FullName -Destination (Join-Path $program 'Nivo.exe') -Force
    }
    else { Copy-Item -LiteralPath $item.FullName -Destination $program -Force }
}
Copy-Item -LiteralPath (Join-Path $runtime 'locales\en-US.pak') -Destination (Join-Path $program 'locales') -Force
foreach ($resource in (Get-ChildItem -LiteralPath (Join-Path $runtime 'resources') -File | Where-Object Name -ne 'default_app.asar')) {
    Copy-Item -LiteralPath $resource.FullName -Destination (Join-Path $program 'resources') -Force
}
foreach ($name in @('index.html', 'night.css', 'tools.html', 'tools.css', 'tools-ui.cjs', 'package.json', 'preload.cjs',
    'cabin-sketch.ttf', 'cabin-sketch-OFL.txt',
    'delius.ttf', 'delius-OFL.txt',
    'coveredbyyourgrace.ttf', 'coveredbyyourgrace-OFL.txt',
    'languages.cjs', 'chrome.cjs', 'main.cjs', 'state.cjs', 'search.cjs', 'destinations.cjs', 'quick-answer.cjs', 'local-answer.cjs',
    'instant-answer.cjs', 'price-answer.cjs', 'viewport.cjs', 'music-shield.cjs', 'login-preload.cjs', 'private-store.cjs',
    'migration.cjs', 'browser-tools.cjs', 'downloads.cjs', 'security.cjs', 'updates.cjs', 'update-key.pem', 'filters.bin', 'youtube.ico')) {
    Copy-Item -LiteralPath (Join-Path $source $name) -Destination $app -Force
}
foreach ($required in @('llama.dll', 'ggml.dll', 'qwen3-0.6b-q3.gguf', 'Qwen-LICENSE.txt', 'llama.cpp-LICENSE.txt')) {
    if (!(Test-Path -LiteralPath (Join-Path $aiBundle $required))) { throw "The AI bundle is missing $required." }
}
$unusedAi = @('llama-completion.exe', 'llama-completion-impl.dll')
foreach ($name in $unusedAi) {
    $old = Join-Path $ai $name
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old }
}
Get-ChildItem -LiteralPath $aiBundle -File | Where-Object { $_.Name -ne 'NivoAnswer.exe' -and $_.Name -notin $unusedAi } | Copy-Item -Destination $ai -Force
$answerWorker = Join-Path $ai 'NivoAnswer.exe'
& $compiler /nologo /target:exe /platform:x64 /unsafe /optimize+ "/out:$answerWorker" (Join-Path $PSScriptRoot 'AnswerWorker.cs')
if ($LASTEXITCODE -ne 0) { throw 'Unable to compile the local AI worker.' }
Copy-Item -LiteralPath (Join-Path $source 'node_modules') -Destination $app -Recurse -Force
Copy-Item -LiteralPath (Join-Path $brand 'Nivo-logo.png') -Destination (Join-Path $app 'logo.png') -Force
Copy-Item -LiteralPath $normalIcon -Destination (Join-Path $program 'Nivo.ico') -Force
$editor = Join-Path $dependencies 'rcedit-x64.exe'
$binary = Join-Path $program 'Nivo.exe'
& $editor $binary --set-icon $normalIcon --set-product-version $version --set-file-version $version `
    --set-version-string 'FileDescription' 'Nivo Browser' --set-version-string 'ProductName' 'Nivo Browser' `
    --set-version-string 'InternalName' 'Nivo' --set-version-string 'OriginalFilename' 'Nivo.exe'
if ($LASTEXITCODE -ne 0) { throw 'Unable to brand Nivo.exe.' }
node (Join-Path $PSScriptRoot 'brand-runtime.cjs') $binary
if ($LASTEXITCODE -ne 0) { throw 'Unable to configure the embedded runtime.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ThirdPartyNotices.txt') -Destination $program -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'LICENSE') -Destination (Join-Path $program 'Nivo-LICENSE.txt') -Force
$filtersSource = Join-Path $program 'Filter Lists'
New-Item -ItemType Directory -Path $filtersSource -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $dependencies 'easylist.txt'),(Join-Path $dependencies 'easyprivacy.txt') -Destination $filtersSource -Force
$meter = Join-Path $program 'MemoryProbe.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$meter" (Join-Path $PSScriptRoot 'MemoryProbe.cs')
if ($LASTEXITCODE -ne 0) { throw 'Unable to compile the RAM probe.' }
$profileSource = Join-Path $PSScriptRoot 'BrowserProfiles.cs'
$profileList = Join-Path $program 'NivoProfiles.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 /define:PROFILE_LIST /reference:System.Web.Extensions.dll "/out:$profileList" $profileSource
if ($LASTEXITCODE -ne 0) { throw 'Unable to compile the browser profile chooser.' }

if ($QA) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'qa.cjs'), (Join-Path $PSScriptRoot 'qa-security.cjs'), (Join-Path $PSScriptRoot 'qa-migration.cjs'), `
        (Join-Path $PSScriptRoot 'qa-music-memory.cjs'), `
        (Join-Path $build 'qa-cert\qa-cert.pem'), (Join-Path $build 'qa-cert\qa-key.pem') -Destination $app -Force
    Copy-Item -LiteralPath (Join-Path $dependencies 'exa-cats.event') -Destination (Join-Path $app 'qa-cats.event') -Force
    Get-Item -LiteralPath (Join-Path $program 'Nivo.exe') | Select-Object Name,Length
    return
}

$archiveTool = 'C:\Program Files\7-Zip\7z.exe'
if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
Push-Location -LiteralPath $program
try {
    & $archiveTool a -tzip -mx=3 -bso0 -bsp0 $archive '*'
    if ($LASTEXITCODE -ne 0) { throw 'Unable to archive the Nivo program.' }
}
finally { Pop-Location }

$common = @('/nologo', '/warn:4', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.IO.Compression.dll', '/reference:System.Web.Extensions.dll',
    "/win32icon:$normalIcon", "/win32manifest:$manifest")
$setupSource = Join-Path $PSScriptRoot 'Setup.cs'
$setupVersionSource = Join-Path $build 'SetupBuildVersion.g.cs'
@"
using System.Reflection;

[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
[assembly: AssemblyInformationalVersion("$displayVersion")]

internal static class SetupBuildVersion
{
    internal const string Value = "$version";
    internal const string Display = "$displayVersion";
}
"@ | Set-Content -LiteralPath $setupVersionSource -Encoding ascii
& $compiler @common /define:UNINSTALL "/out:$remove" $setupSource $setupVersionSource $profileSource
if ($LASTEXITCODE -ne 0) { throw 'Unable to compile the Nivo uninstaller.' }
$framework = Split-Path $compiler
$uiReferences = @("/reference:$framework\WPF\WindowsBase.dll", "/reference:$framework\WPF\PresentationCore.dll",
    "/reference:$framework\WPF\PresentationFramework.dll", "/reference:$framework\System.Xaml.dll")
$setupWindow = Join-Path $PSScriptRoot 'SetupWindow.cs'
$setupMarkup = Join-Path $PSScriptRoot 'SetupWindow.xaml'
$installerDefines = @(if ($WebsiteInstaller) { '/define:WEBSITE_INSTALLER' })
& $compiler @common @uiReferences @installerDefines "/out:$installer" "/resource:$archive,nivo.payload.zip" "/resource:$remove,nivo.uninstall.exe" `
    "/resource:$setupMarkup,nivo.setup-window.xaml" $setupSource $setupVersionSource $setupWindow $profileSource
if ($LASTEXITCODE -ne 0) { throw 'Unable to compile Nivo Setup.' }
Get-Item -LiteralPath $archive,$installer | Select-Object Name,Length

