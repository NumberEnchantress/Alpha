// Build the Android APK on this Windows PC in one command.
//
// `tauri android build` compiles the Rust library, puts it into the Android
// project (by symlink, which Windows refuses without Developer Mode), then runs
// Gradle, whose Rust task can't find npm.bat on this PC. This script lets Tauri
// compile each target, copies the library in itself, and runs Gradle with
// Tauri's Rust tasks skipped.
//
// Usage, from the repo root:  node src-tauri/scripts/android-build.mjs [--release]
// Needs JAVA_HOME, ANDROID_HOME and NDK_HOME (see src-tauri/ANDROID.md).
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const release = process.argv.includes("--release");
const profile = release ? "release" : "debug";
const Profile = release ? "Release" : "Debug";
const tauriDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(tauriDir, "..");
const android = join(tauriDir, "gen", "android");
const targets = [
  { rust: "aarch64", triple: "aarch64-linux-android", abi: "arm64-v8a", arch: "arm64" },
  { rust: "x86_64", triple: "x86_64-linux-android", abi: "x86_64", arch: "x86_64" },
];

// Rust writes source file paths into the library. Replace this PC's prefix so
// the APK holds no local paths.
const env = {
  ...process.env,
  RUSTFLAGS: `${process.env.RUSTFLAGS ?? ""} --remap-path-prefix=${homedir()}=/build`.trim(),
};

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", shell: true, env });
  process.stdout.write(r.stdout ?? "");
  process.stderr.write(r.stderr ?? "");
  return r;
}

for (const t of targets) {
  const args = ["--yes", "@tauri-apps/cli@2", "android", "build", "--apk", "--ci", "--target", t.rust];
  if (!release) args.push("--debug");
  const r = run("npx", args, root);
  const lib = join(tauriDir, "target", t.triple, profile, "libalpha_lib.so");
  // Tauri may stop after the Rust build: at the symlink step, or inside its own
  // Gradle run (whose Rust task can't find npm.bat). Either is fine here, as
  // long as cargo finished: we copy the library and run Gradle ourselves.
  const out = ((r.stdout ?? "") + (r.stderr ?? "")).replace(/\x1b\[[0-9;]*m/g, "");
  const rustDone = /Finished `(dev|release)` profile/.test(out);
  if (r.status !== 0 && !rustDone) {
    console.error(`Rust build for ${t.rust} failed; stopping.`);
    process.exit(1);
  }
  const dest = join(android, "app", "src", "main", "jniLibs", t.abi);
  mkdirSync(dest, { recursive: true });
  copyFileSync(lib, join(dest, "libalpha_lib.so"));
  console.log(`copied ${t.triple}/${profile}/libalpha_lib.so into jniLibs/${t.abi}`);
}

const gradle = `"${join(android, process.platform === "win32" ? "gradlew.bat" : "gradlew")}"`;
const skip = ["Universal", ...targets.map((t) => t.arch.replace(/^./, (c) => c.toUpperCase()))]
  .flatMap((a) => ["-x", `rustBuild${a}${Profile}`]);
const g = run(gradle, [
  `assembleUniversal${Profile}`,
  `-PabiList=${targets.map((t) => t.abi).join(",")}`,
  `-ParchList=${targets.map((t) => t.arch).join(",")}`,
  `-PtargetList=${targets.map((t) => t.rust).join(",")}`,
  ...skip, "--console=plain",
], android);
if (g.status !== 0) process.exit(g.status ?? 1);
console.log(`APK: src-tauri/gen/android/app/build/outputs/apk/universal/${profile}/`);
