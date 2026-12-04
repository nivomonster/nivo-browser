param([switch] $Initialize)

$ErrorActionPreference = 'Stop'
$build = Join-Path $PSScriptRoot 'build'
$protectedKey = Join-Path $build 'nivo-release-signing-key.dpapi'
$publicKey = Join-Path $PSScriptRoot 'source\update-key.pem'
$rsa = [Security.Cryptography.RSA]::Create()

try {
    if ($Initialize) {
        if ((Test-Path -LiteralPath $protectedKey) -or (Test-Path -LiteralPath $publicKey)) {
            throw 'The release key already exists. Reuse it so installed versions can verify updates.'
        }
        New-Item -ItemType Directory -Path $build -Force | Out-Null
        $rsa.KeySize = 3072
        $keyBytes = $rsa.ExportPkcs8PrivateKey()
        try {
            $blob = [Security.Cryptography.ProtectedData]::Protect($keyBytes, $null, 'CurrentUser')
            [IO.File]::WriteAllBytes($protectedKey, $blob)
            [IO.File]::WriteAllText($publicKey, $rsa.ExportSubjectPublicKeyInfoPem() + "`n")
        }
        finally { [Array]::Clear($keyBytes, 0, $keyBytes.Length) }
        return
    }

    $blob = [IO.File]::ReadAllBytes($protectedKey)
    $keyBytes = [Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')
    try { $consumed = 0; $rsa.ImportPkcs8PrivateKey($keyBytes, [ref] $consumed) }
    finally { [Array]::Clear($keyBytes, 0, $keyBytes.Length) }
    if ($rsa.ExportSubjectPublicKeyInfoPem().Trim() -ne [IO.File]::ReadAllText($publicKey).Trim()) {
        throw 'The signing key does not match the public key packaged with Nivo.'
    }

    $version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source\package.json') -Raw | ConvertFrom-Json).version
    $name = "Nivo-$version-Setup.exe"
    $package = Get-Item -LiteralPath (Join-Path $build $name)
    if ($package.VersionInfo.FileVersion -ne "$version.0") { throw 'The installer has a different file version.' }
    $hash = (Get-FileHash -LiteralPath $package.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    $expires = [DateTimeOffset]::UtcNow.AddDays(90).ToUnixTimeSeconds()
    $message = [Text.Encoding]::ASCII.GetBytes("NivoBrowserUpdate-v1`nwin32-x64`n$version`n$($package.Length)`n$hash`n$expires")
    $signature = $rsa.SignData($message, [Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.RSASignaturePadding]::Pss)
    $manifest = [ordered]@{ version = $version; bytes = $package.Length; sha256 = $hash
        expires = $expires; signature = [Convert]::ToBase64String($signature) }
    $feed = Join-Path $build 'updates\windows-x64'
    New-Item -ItemType Directory -Path $feed -Force | Out-Null
    $manifestFile = Join-Path $feed 'latest.json'
    [IO.File]::WriteAllText($manifestFile, ($manifest | ConvertTo-Json) + "`n")
    Get-Item -LiteralPath $manifestFile
}
finally { $rsa.Dispose() }
