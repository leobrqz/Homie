import { spawnSync } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const variant = process.argv[2] === "release" ? "release" : "debug";
const requiredSigning = [
  "OURHOME_ANDROID_KEYSTORE",
  "OURHOME_ANDROID_STORE_PASSWORD",
  "OURHOME_ANDROID_KEY_ALIAS",
  "OURHOME_ANDROID_KEY_PASSWORD",
];
if (variant === "release" && requiredSigning.some((name) => !process.env[name])) {
  throw new Error(`Para gerar release assinada, configure: ${requiredSigning.join(", ")}.`);
}

if (!process.env.ANDROID_HOME && process.env.LOCALAPPDATA) {
  const sdkPath = join(process.env.LOCALAPPDATA, "Android", "Sdk");
  process.env.ANDROID_HOME = sdkPath;
  process.env.ANDROID_SDK_ROOT ??= sdkPath;
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32", env: process.env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} terminou com código ${result.status}.`);
}

run("npm", ["run", "build"]);
run("npx", ["cap", "sync", "android"]);
const gradleCommand = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
run(gradleCommand, [`app:assemble${variant[0].toUpperCase()}${variant.slice(1)}`], join(root, "android"));

const apkName = variant === "debug" ? "app-debug.apk" : "app-release.apk";
const apk = join(root, "android", "app", "build", "outputs", "apk", variant, apkName);
const destination = join(root, "dist", "ourhome-universal.apk");
await mkdir(join(root, "dist"), { recursive: true });
await copyFile(apk, destination);
console.log(`APK universal salvo em ${destination}`);
