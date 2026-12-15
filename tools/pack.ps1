# Builds store/screenick-<version>.zip with only the files the extension needs
# at runtime, using forward-slash paths (the Web Store rejects backslashes).
#   powershell -File tools/pack.ps1

$root = Resolve-Path "$PSScriptRoot\.."
$version = (Get-Content "$root\manifest.json" -Raw | ConvertFrom-Json).version
$out = Join-Path $root "store\screenick-$version.zip"

$files = @(
  'manifest.json', 'background.js', 'content.js', 'effects.js', 'theme.css',
  'popup.html', 'popup.css', 'popup.js', 'options.html', 'options.css', 'options.js',
  'offscreen.html', 'offscreen.js', 'sounds.js',
  'fonts/PlusJakartaSans.woff2', 'fonts/OFL.txt',
  'icons/brand.svg', 'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png',
  'icons/holiday/icon16.png', 'icons/holiday/icon32.png', 'icons/holiday/icon48.png', 'icons/holiday/icon128.png'
)
$files += Get-ChildItem "$root\fx" -Filter *.js | ForEach-Object { "fx/$($_.Name)" }
$fxIcons = 'christmas','hair','ghost','blackhole','snap','prisonBars','crack','glitch','confetti','fireworks','bugs',
           'spiderman','webShooter','underwater','snowstorm','thunderstorm','random','schedule','settings'
$files += $fxIcons | ForEach-Object { "icons/fx/$_.png" }
$files += 1..3 | ForEach-Object { "icons/fx/snap-frame-$_.webp" }
$files += Get-ChildItem "$root\fx\ghost" -Filter *.webp | ForEach-Object { "fx/ghost/$($_.Name)" }

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
if (Test-Path $out) { Remove-Item $out }
$zip = [IO.Compression.ZipFile]::Open($out, 'Create')
try {
  foreach ($f in $files) {
    $src = Join-Path $root $f
    if (-not (Test-Path $src)) { throw "missing: $f" }
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $src, $f, 'Optimal')
  }
} finally { $zip.Dispose() }
"{0}  ({1} files, {2:N0} KB)" -f $out, $files.Count, ((Get-Item $out).Length / 1KB)
