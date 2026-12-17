param(
    [string]$JdkHome = ""
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$WorkspaceRoot = Split-Path -Parent $ProjectRoot
$WebSource = Join-Path $WorkspaceRoot "final-calculate"
$SdkRoot = Join-Path $env:LOCALAPPDATA "Android\Sdk"
$BuildTools = Join-Path $SdkRoot "build-tools\36.0.0"
$PlatformJar = Join-Path $SdkRoot "platforms\android-37.0\android.jar"

if (-not (Test-Path $PlatformJar)) {
    throw "android.jar not found at $PlatformJar"
}
if (-not (Test-Path (Join-Path $BuildTools "aapt2.exe"))) {
    throw "Android build-tools 36.0.0 not found at $BuildTools"
}

if (-not $JdkHome) {
    if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\javac.exe"))) {
        $JdkHome = $env:JAVA_HOME
    } else {
        $javacCmd = Get-Command javac -ErrorAction SilentlyContinue
        if ($javacCmd) {
            $JdkHome = Split-Path -Parent (Split-Path -Parent $javacCmd.Source)
        }
    }
}

if (-not $JdkHome -or -not (Test-Path (Join-Path $JdkHome "bin\javac.exe"))) {
    throw "JDK not found. Pass -JdkHome <path-to-jdk> or set JAVA_HOME."
}

$JavaExe = Join-Path $JdkHome "bin\java.exe"
$JavacExe = Join-Path $JdkHome "bin\javac.exe"
$KeytoolExe = Join-Path $JdkHome "bin\keytool.exe"
$Aapt2Exe = Join-Path $BuildTools "aapt2.exe"
$D8Jar = Join-Path $BuildTools "lib\d8.jar"
$ZipalignExe = Join-Path $BuildTools "zipalign.exe"
$ApksignerJar = Join-Path $BuildTools "lib\apksigner.jar"

$BuildDir = Join-Path $ProjectRoot "build"
$AssetsWww = Join-Path $ProjectRoot "assets\www"
$MipmapDir = Join-Path $ProjectRoot "res\mipmap-xxxhdpi"
$GenDir = Join-Path $BuildDir "gen"
$ObjDir = Join-Path $BuildDir "obj"
$ResFlatDir = Join-Path $BuildDir "res_flat"
$DexDir = Join-Path $BuildDir "dex"
$KeystorePath = Join-Path $BuildDir "debug.keystore"
$OutputApk = Join-Path $WorkspaceRoot "StockLotEntry.apk"

if (Test-Path $BuildDir) { Remove-Item $BuildDir -Recurse -Force }
if (Test-Path $AssetsWww) { Remove-Item $AssetsWww -Recurse -Force }
New-Item -ItemType Directory -Force -Path $AssetsWww, $MipmapDir, $GenDir, $ObjDir, $ResFlatDir, $DexDir | Out-Null

# Sync web app files into Android assets/www and launcher icon
Copy-Item -Path (Join-Path $WebSource "*") -Destination $AssetsWww -Recurse -Force
Copy-Item -Path (Join-Path $WebSource "icons\icon-192.png") -Destination (Join-Path $MipmapDir "ic_launcher.png") -Force

# 1. Compile Android resources with aapt2
& $Aapt2Exe compile --dir (Join-Path $ProjectRoot "res") -o (Join-Path $ResFlatDir "resources.zip")
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

# 2. Link resources + assets into base unsigned APK and generate R.java
$BaseApk = Join-Path $BuildDir "base-unaligned.apk"
& $Aapt2Exe link `
    -o $BaseApk `
    -I $PlatformJar `
    --manifest (Join-Path $ProjectRoot "AndroidManifest.xml") `
    -A (Join-Path $ProjectRoot "assets") `
    --java $GenDir `
    -R (Join-Path $ResFlatDir "resources.zip") `
    --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 3. Compile Java sources (MainActivity + generated R.java)
$JavaFiles = Get-ChildItem -Path $ProjectRoot\src, $GenDir -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
& $JavacExe --release 11 -classpath $PlatformJar -d $ObjDir $JavaFiles
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

# 4. Convert .class files into classes.dex via d8
$ClassFiles = Get-ChildItem -Path $ObjDir -Recurse -Filter "*.class" | ForEach-Object { $_.FullName }
& $JavaExe -cp $D8Jar com.android.tools.r8.D8 --min-api 24 --lib $PlatformJar --output $DexDir $ClassFiles
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

# 5. Add classes.dex into APK zip cleanly
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$ZipArchive = [System.IO.Compression.ZipFile]::Open($BaseApk, [System.IO.Compression.ZipArchiveMode]::Update)
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($ZipArchive, (Join-Path $DexDir "classes.dex"), "classes.dex") | Out-Null
$ZipArchive.Dispose()

# 6. Zipalign APK
$AlignedApk = Join-Path $BuildDir "aligned.apk"
& $ZipalignExe -f -p 4 $BaseApk $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# 7. Generate signing keystore and sign APK with apksigner (v1 + v2 + v3)
& $KeytoolExe -genkeypair -v -keystore $KeystorePath -storepass android -alias stocklot -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=StockLotEntry,O=StockLot,C=IN" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "keytool failed" }

& $JavaExe -jar $ApksignerJar sign `
    --ks $KeystorePath `
    --ks-pass pass:android `
    --ks-key-alias stocklot `
    --key-pass pass:android `
    --out $OutputApk `
    $AlignedApk
if ($LASTEXITCODE -ne 0) { throw "apksigner sign failed" }

# 8. Verify APK signature
& $JavaExe -jar $ApksignerJar verify --verbose $OutputApk
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

Write-Host "APK_BUILT_SUCCESSFULLY: $OutputApk"
