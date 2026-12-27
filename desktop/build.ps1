# Run from PowerShell on x64 Windows with .NET Framework 4.8.
param([string]$BundleDirectory)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sdk = Join-Path $PSScriptRoot 'packages'
$version = '1.0.3650.58'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$libs = @(
    "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll"
    "$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll"
    "$sdk\runtimes\win-x64\native\WebView2Loader.dll"
)
if (($libs | Where-Object { -not (Test-Path -LiteralPath $_) }) -or
    -not (Test-Path -LiteralPath "$sdk\Microsoft.Web.WebView2.nuspec") -or
    ([xml](Get-Content -LiteralPath "$sdk\Microsoft.Web.WebView2.nuspec" -Raw)).package.metadata.version -ne $version) {
    $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg"
    $archive = Join-Path $PSScriptRoot "webview2-$version.zip"
    Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne '911A472128C82AC8BAA0C486C23342CC9DD6E7DC50D754E676726642CA065C60') {
        throw 'WebView2 SDK archive checksum mismatch.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $sdk -Force
    Remove-Item -LiteralPath $archive
}

$output = if ($BundleDirectory) { (Get-Item -LiteralPath $BundleDirectory).FullName } else { $root }
$exe = if ($BundleDirectory) { Join-Path $output 'Dayleaf.exe' } else { Join-Path $output '拾页.exe' }
$params = @(
    '/nologo', '/codepage:65001', '/target:winexe', '/platform:x64', '/optimize+',
    '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
    "/reference:$($libs[0])", "/reference:$($libs[1])",
    "/win32manifest:$PSScriptRoot\app.manifest", "/out:$exe"
)
$icon = Join-Path $root 'public\icon.ico'
if ($BundleDirectory) { $params += '/define:DAYLEAF_BUNDLE' }
if (Test-Path -LiteralPath $icon) { $params += "/win32icon:$icon" }
& $compiler @params "$PSScriptRoot\Shiye.cs"
if ($LASTEXITCODE -ne 0) { throw 'Could not build the desktop application.' }
Copy-Item -LiteralPath $libs -Destination $output -Force
$notices = if ($BundleDirectory) { $output } else { $PSScriptRoot }
foreach ($name in 'LICENSE','NOTICE') {
    Copy-Item -LiteralPath "$sdk\$name.txt" -Destination "$notices\WebView2.$name.txt" -Force
}
Write-Output $exe
