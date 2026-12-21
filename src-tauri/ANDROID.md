# Alpha on Android (Tauri 2)

The web app at the repo root, wrapped as an Android app with Tauri 2. One codebase: the web files are bundled as they are, and everything Android-specific lives under `src-tauri/`.

## What is bundled

Before each build, `scripts/stage-web.mjs` copies the web app (`index.html`, `css/`, `js/`, `vendor/`, `data/`) into `src-tauri/web/` (git-ignored), and Tauri packages that folder. It copies only files git tracks, so an untracked or ignored file in those folders (a stray file dropped into `data/`, say) is never packaged. So the Android app is always built from the web app in the same commit, with no Android-specific step for web changes.

Every top-level entry of the repo must be listed in the script as web or not web. A new folder stops the build until someone classifies it, so nothing can silently go missing from the app, and nothing unintended can silently reach it.

The page may load an optional data file from outside the repo (`src="../..."`, e.g. `../data/local/store.js`). The script drops those tags from the packaged copy, so such a file never reaches the app. (Tauri answers a missing file with `index.html`, so the page's own "drop the tag if missing" would not fire.)

## Toolchain

| Piece | Version used | Notes |
|---|---|---|
| Tauri CLI | 2.12.4 | `npx @tauri-apps/cli@2`, no install needed |
| Rust | 1.99 stable | targets `aarch64-linux-android` (phones) and `x86_64-linux-android` (emulator); `tauri android init` also adds `armv7-linux-androideabi` and `i686-linux-android` |
| Android SDK | platform 37 | the Gradle build installs it on first run (`compileSdk = 37`) |
| Android NDK | r29 (29.0.14206865) | install with `sdkmanager --package_file=<file>` holding `ndk;29.0.14206865`; on Windows the `.bat` splits a `;` in a plain argument |
| JDK | 21 | |
| Node | any recent | for the CLI and the two scripts |

Environment for every command below: `JAVA_HOME` (the JDK), `ANDROID_HOME` (the SDK), `NDK_HOME` (the NDK folder inside the SDK).

## Build

From the repo root, on Windows without Developer Mode (the usual case):

```
node src-tauri/scripts/android-build.mjs            # debug APK, arm64 + x86_64
node src-tauri/scripts/android-build.mjs --release  # release (unsigned; see Open items)
```

`tauri android build` compiles the Rust library and then symlinks it into the Android project, and Windows refuses symlinks without Developer Mode. The script lets Tauri compile each target, copies the library in instead, and runs Gradle with Tauri's Rust tasks skipped. With Developer Mode on, or on macOS or Linux, the plain command works:

```
npx @tauri-apps/cli@2 android build --debug --apk --target aarch64 x86_64
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/universal/debug/`. A debug APK is about 270 MB, because the Rust libraries keep their debug symbols. A first build compiles a few hundred Rust crates per target and needs several GB of free disk for `src-tauri/target/`.

To regenerate the Android project from scratch: `npx @tauri-apps/cli@2 android init`. That overwrites `gen/android/`, including the insets change in `MainActivity.kt`.

## Build for a phone (release, arm64)

A release build is about 11 MB, where the debug build is about 270 MB. From the repo root:

```
export RUSTFLAGS="--remap-path-prefix=<your home folder>=/build"      # keeps local paths out of the library
npx @tauri-apps/cli@2 android build --apk --ci --target aarch64      # compiles the optimised library, then stops in Gradle
cd src-tauri/gen/android
gradlew assembleArm64Release -PabiList=arm64-v8a -ParchList=arm64 -PtargetList=aarch64 -x rustBuildArm64Release -x rustBuildUniversalRelease
```

The first command builds `target/aarch64-linux-android/release/libalpha_lib.so` and puts it in `jniLibs/arm64-v8a`. Then it stops: Gradle's own Rust task can't find `npm.bat`, so the second command runs Gradle with that task skipped. If the library didn't land in `jniLibs/arm64-v8a`, copy it there by hand.

Gradle writes an unsigned APK to `app/build/outputs/apk/arm64/release/`. Align and sign it (build-tools 36.1.0):

```
zipalign -f -p 4 app-arm64-release-unsigned.apk aligned.apk
apksigner sign --ks <keystore> --ks-key-alias <alias> --out alpha-<version>-arm64.apk aligned.apk
```

For now it's signed with the SDK's debug keystore (`~/.android/debug.keystore`, alias `androiddebugkey`). Installs signed with one key can only be updated by builds signed with the same key. Sideloaded copies go in `Alpha/_dist/` (outside the repo), with install steps in `_dist/INSTALL.md`.

## Install and run

```
adb install -r src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk
adb shell am start -n org.example.alpha.debug/org.example.alpha.MainActivity
```

## Android-side changes

- `AndroidManifest.xml` declares `CAMERA` (and the camera feature as optional) for the Camera screen. Tauri's generated web-chrome client turns the page's `getUserMedia` request into Android's own permission prompt; on refusal the page shows its "refused" message.
- `MainActivity.kt` pads the web view by the system bars, display cutout and keyboard. Android 15+ draws apps edge to edge, and without this the header sits under the status bar and the keyboard covers the results.

## Tested

Last parity check: 2026-11-18, built from main at the basket-presets commit. Emulator, Android 16 (API 36), x86_64: store basket presets with stacked colours, dark mode following the system, search, shelf and the map v2 all as on the web, no console errors.

First check, 2026-11-13, emulator, Android 16 (API 36), x86_64:
- installs and launches;
- loads the simulated-stock store with no console errors;
- search for `atorva 40` lists 6 matches;
- choosing one shows its place (robot P) and highlights it on the floor map;
- the keyboard no longer covers the results.

Not tested: a real phone (the arm64 build), a release build.

## Open items

- **App id** `org.example.alpha` is a placeholder. It has to change before any store release, and it can't change after one.
- **Icons** are Tauri's defaults.
- **CSP** is off (`"csp": null`), matching the web app today.
- **Release builds** need a signing key, which is not set up.
- **Phone layout** is the web app's own. On a phone-width screen the floor map is wider than the screen. That belongs to the shared web files, not the shell.
