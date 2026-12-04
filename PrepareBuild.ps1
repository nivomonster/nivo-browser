$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force deps, deps/build-tools, deps/ai/bundle | Out-Null

function Get-PinnedFile($Url, $File, $Sha256) {
    if (!(Test-Path -LiteralPath $File) -or (Get-FileHash -LiteralPath $File).Hash -ne $Sha256) {
        curl.exe --fail --silent --show-error --location --retry 2 $Url --output $File
        if ($LASTEXITCODE -ne 0) { throw "Download failed for $File" }
    }
    if ((Get-FileHash -LiteralPath $File).Hash -ne $Sha256) { throw "Checksum mismatch for $File" }
}

Get-PinnedFile 'https://github.com/electron/electron/releases/download/v45.5.0/electron-v45.5.0-win32-x64.zip' 'deps/electron-v45.5.0-win32-x64.zip' '20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd'
Expand-Archive -LiteralPath deps/electron-v45.5.0-win32-x64.zip -DestinationPath deps/electron-45.5.0 -Force
Get-PinnedFile 'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe' 'deps/rcedit-x64.exe' '3E7801DB1A5EDBEC91B49A24A094AAD776CB4515488EA5A4CA2289C400EADE2A'
Get-PinnedFile 'https://github.com/ggml-org/llama.cpp/releases/download/b12359/llama-b12359-bin-win-cpu-x64.zip' 'deps/llama.zip' '837c1655e87df3b66989f4be33a792a1399c785bf259038dc75c900096683e69'
Expand-Archive -LiteralPath deps/llama.zip -DestinationPath deps/llama -Force
Get-ChildItem deps/llama -File | Where-Object { $_.Name -match '^(ggml(?:-base|-cpu.*)?|llama(?:-common)?|libomp)\.dll$' -or $_.Name -eq 'LICENSE-LLVM-OpenMP' } | Copy-Item -Destination deps/ai/bundle -Force
Get-PinnedFile 'https://huggingface.co/bartowski/Qwen_Qwen3-0.6B-GGUF/resolve/60b85c0e3d8fe0f6474f406922a26d12aca4550d/Qwen_Qwen3-0.6B-Q3_K_S.gguf' 'deps/ai/bundle/qwen3-0.6b-q3.gguf' 'C6552632340FF82D8EA6F519C384EEDE4DD37933B200A05890A65DABAE612327'
Copy-Item assets/Qwen-LICENSE.txt, assets/llama.cpp-LICENSE.txt -Destination deps/ai/bundle -Force
Copy-Item assets/filters/easylist.txt, assets/filters/easyprivacy.txt -Destination deps -Force
Copy-Item assets/package.json, assets/package-lock.json -Destination deps/build-tools -Force
npm.cmd ci --prefix deps/build-tools --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'Build dependency installation failed.' }
npm.cmd ci --prefix source --omit=dev --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw 'Application dependency installation failed.' }
node compile-filters.cjs
if ($LASTEXITCODE -ne 0) { throw 'Filter compilation failed.' }
