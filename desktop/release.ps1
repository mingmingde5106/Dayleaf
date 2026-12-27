#Requires -Version 7.0
# Run npm ci first. Release packages are built from an explicit allowlist.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
try {
    $version = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a numeric major.minor.patch version' }
    $name = "Dayleaf-$version-win-x64"
    $work = Join-Path $root ('.work\dist-' + [guid]::NewGuid().ToString('N').Substring(0,10))
    $stage = Join-Path $work 'Dayleaf'
    $out = Join-Path $root 'release'
    New-Item -ItemType Directory -Path $stage, $out -Force | Out-Null

    & npm.cmd run build
    if ($LASTEXITCODE) { throw 'Frontend build failed' }
    & "$PSScriptRoot\build.ps1" -BundleDirectory $stage
    if ((Get-Item "$stage\Dayleaf.exe").VersionInfo.FileVersion -ne "$version.0") {
        throw 'Dayleaf.exe version does not match package.json'
    }
    Copy-Item -LiteralPath 'auth.py','memory.py','model_api.py','server.py','storage.py',
        'LICENSE','THIRD_PARTY.txt','docs\使用指南.md' -Destination $stage
    Copy-Item -LiteralPath 'dist' -Recurse -Destination $stage
    & python3 -I -B "$PSScriptRoot\bundle_runtime.py" $stage
    if ($LASTEXITCODE) { throw 'Runtime packaging failed' }

    $wix = Join-Path $root '.work\wixnuget.zip'
    if (-not (Test-Path -LiteralPath $wix)) {
        Invoke-WebRequest -Uri 'https://api.nuget.org/v3-flatcontainer/wix/3.14.1/wix.3.14.1.nupkg' -OutFile $wix
    }
    if ((Get-FileHash -LiteralPath $wix).Hash -ne '15D50463C73DCE31FBEA5440AC33AF47E92D54D4188166D207E9E39577B8FE0F') {
        throw 'WiX archive checksum mismatch'
    }
    Expand-Archive -LiteralPath $wix -DestinationPath "$work\wix"
    & python3 -I -B "$PSScriptRoot\installer.py" $stage $version "$work\wix\tools" "$work\$name.msi"
    if ($LASTEXITCODE) { throw 'MSI build failed' }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, "$work\$name.zip",
        [IO.Compression.CompressionLevel]::Optimal, $true, [Text.Encoding]::UTF8)
    $checksums = foreach ($file in "$name.msi","$name.zip") {
        $hash = (Get-FileHash -LiteralPath "$work\$file" -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $file"
        Copy-Item -LiteralPath "$work\$file" -Destination $out
    }
    $checksums | Set-Content -LiteralPath "$out\SHA256SUMS.txt" -Encoding ascii
    $checksums
} finally {
    Pop-Location
}
