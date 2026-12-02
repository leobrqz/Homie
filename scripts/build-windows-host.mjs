import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { optionalPackageDisposition } from "./windows-runtime-prune.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distRoot = resolve(root, "dist");
const buildRoot = resolve(distRoot, "windows-host-build");
const finalRoot = resolve(distRoot, "windows-host");
const payloadRoot = join(buildRoot, "payload");
const resourcesRoot = join(payloadRoot, "resources");
const appRoot = join(resourcesRoot, "app");
const runtimeRoot = join(resourcesRoot, "runtime");
const packageRoots = new Set();

function assertContained(path, base) {
  const rel = relative(base, path);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || resolve(path) !== path) {
    throw new Error(`Refusing to use a build path outside dist: ${path}`);
  }
}

function run(command, args, options = {}) {
  execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });
}

function findPackageRoot(name, fromDirectory) {
  let cursor = fromDirectory;
  while (true) {
    const candidate = join(cursor, "node_modules", ...name.split("/"));
    const manifest = join(candidate, "package.json");
    if (existsSync(manifest)) {
      const data = JSON.parse(readFileSync(manifest, "utf8"));
      if (data.name === name) return candidate;
    }
    const parent = dirname(cursor);
    if (parent === cursor) return null;
    cursor = parent;
  }
}

function addPackage(name, fromDirectory, optional = false) {
  const packageRoot = findPackageRoot(name, fromDirectory);
  if (!packageRoot) {
    if (optional) return;
    throw new Error(`Required Windows runtime dependency is missing: ${name}`);
  }
  const identity = resolve(packageRoot).toLowerCase();
  if (packageRoots.has(identity)) return;
  const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
  if (optionalPackageDisposition(packageRoot, manifest.os, manifest.cpu) === "skip") {
    if (optional) return;
    throw new Error(`Runtime dependency ${name} does not support Windows x64.`);
  }
  packageRoots.add(identity);
  const installedModulesRoot = join(root, "node_modules");
  const installedRelativePath = relative(installedModulesRoot, packageRoot);
  if (installedRelativePath === ".." || installedRelativePath.startsWith(`..${sep}`)) {
    throw new Error(`Dependency resolved outside node_modules: ${name}`);
  }
  const destination = join(appRoot, "node_modules", installedRelativePath);
  copyRuntimePackage(packageRoot, destination, name);
  // better-sqlite3 uses its prebuilt binding at runtime; prebuild-install runs only during npm installation.
  const buildOnlyDependencies = name === "better-sqlite3" ? new Set(["prebuild-install"]) : new Set();
  for (const dependency of Object.keys(manifest.dependencies ?? {})) {
    if (!buildOnlyDependencies.has(dependency)) addPackage(dependency, packageRoot);
  }
  for (const dependency of Object.keys(manifest.optionalDependencies ?? {})) addPackage(dependency, packageRoot, true);
  for (const peerName of Object.keys(manifest.peerDependencies ?? {})) {
    if (findPackageRoot(peerName, packageRoot)) addPackage(peerName, packageRoot, true);
  }
}

function copyRuntimePackage(source, destination, name) {
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(source, destination, {
    recursive: true,
    dereference: true,
    filter(sourcePath) {
      const rel = relative(source, sourcePath).replaceAll("\\", "/");
      if (!rel) return true;
      const segments = rel.split("/");
      if (segments.some((segment) => ["test", "tests", "__tests__", "docs", "doc", "examples", "example", "benchmarks", "coverage", ".github"].includes(segment))) return false;
      if (/\.(?:map|tsbuildinfo|d\.ts)$/i.test(rel)) return false;
      if (/^(?:readme|changelog|history|contributing|code_of_conduct|security)(?:\.|$)/i.test(segments.at(-1)) && !/^license(?:\.|$)/i.test(segments.at(-1))) return false;
      if (name === "better-sqlite3" && /(?:^|\/)deps\/sqlite3\/sqlite3\.(?:c|h)$/i.test(rel)) return false;
      if (name === "velopack" && rel.startsWith("lib/native/")) {
        return rel === "lib/native/velopack_nodeffi_win_x64_msvc.node";
      }
      return true;
    },
  });
}

function copyCompiledTree(source, destination) {
  if (!existsSync(source)) throw new Error(`Required compiled output is missing: ${source}`);
  cpSync(source, destination, {
    recursive: true,
    filter(sourcePath) {
      const rel = relative(source, sourcePath).replaceAll("\\", "/");
      return !/(?:\.test\.[cm]?js|\.map|\.tsbuildinfo)$/i.test(rel);
    },
  });
}

function locateFrameworkCompiler() {
  const windows = process.env.WINDIR ?? "C:\\Windows";
  const framework = join(windows, "Microsoft.NET", "Framework64", "v4.0.30319");
  const csc = join(framework, "csc.exe");
  const references = ["System.dll", "System.Core.dll", "System.Drawing.dll", "System.Net.Http.dll", "System.Windows.Forms.dll", "netstandard.dll"]
    .map((name) => join(framework, name));
  if (!existsSync(csc)) throw new Error("Windows host build requires the x64 .NET Framework 4 compiler at %WINDIR%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe.");
  for (const reference of references) {
    if (!existsSync(reference)) throw new Error(`Windows host build requires the in-box .NET Framework reference ${reference}.`);
  }
  return { csc, framework, references };
}

try {
  assertContained(buildRoot, distRoot);
  assertContained(finalRoot, distRoot);
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error("O host Windows OurHome deve ser compilado em Windows com Node.js x64.");
  }

  const packageManifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const nodeRuntime = join(root, "node_modules", "node-win-x64", "bin", "node.exe");
  if (!existsSync(nodeRuntime)) throw new Error("O runtime Node.js x64 incluído não foi encontrado em node_modules/node-win-x64.");
  const { csc, references } = locateFrameworkCompiler();
  const velopackSdkAssembly = process.env.OURHOME_VELOPACK_SDK_ASSEMBLY;
  const newtonsoftAssembly = process.env.OURHOME_NEWTONSOFT_ASSEMBLY;
  if (!velopackSdkAssembly || !existsSync(velopackSdkAssembly)) {
    throw new Error("Build Windows through scripts/build-windows.ps1 to restore the pinned Velopack .NET Framework SDK into dist staging.");
  }
  if (!newtonsoftAssembly || !existsSync(newtonsoftAssembly)) {
    throw new Error("Pinned Newtonsoft.Json .NET Framework assembly is required by the Velopack launcher SDK.");
  }
  rmSync(buildRoot, { recursive: true, force: true });
  mkdirSync(appRoot, { recursive: true });
  mkdirSync(runtimeRoot, { recursive: true });

  const cscArgs = ["/nologo", "/target:winexe", "/platform:x64", "/optimize+", `/out:${join(payloadRoot, "OurHome.exe")}`];
  for (const reference of references) cscArgs.push(`/reference:${reference}`);
  cscArgs.push(`/reference:${velopackSdkAssembly}`, `/reference:${newtonsoftAssembly}`);
  cscArgs.push(join(root, "desktop", "launcher", "OurHome.cs"));
  run(csc, cscArgs);
  cpSync(velopackSdkAssembly, join(payloadRoot, "Velopack.dll"));
  cpSync(newtonsoftAssembly, join(payloadRoot, "Newtonsoft.Json.dll"));

  copyCompiledTree(join(distRoot, "public"), join(appRoot, "dist", "public"));
  copyCompiledTree(join(distRoot, "server"), join(appRoot, "dist", "server"));
  copyCompiledTree(join(distRoot, "shared"), join(appRoot, "dist", "shared"));
  cpSync(join(root, "server", "migrations"), join(appRoot, "dist", "server", "migrations"), {
    recursive: true,
    filter(sourcePath) { return sourcePath.endsWith(".sql") || statSync(sourcePath).isDirectory(); },
  });
  cpSync(nodeRuntime, join(runtimeRoot, "node.exe"));
  writeFileSync(join(appRoot, "package.json"), JSON.stringify({
    name: "ourhome",
    version: packageManifest.version,
    private: true,
    type: "module",
  }, null, 2));
  writeFileSync(join(payloadRoot, "homie.cmd"), [
    "@echo off",
    "setlocal",
    "set \"OURHOME_HOMIE_DIR=%~dp0\"",
    "if not exist \"%OURHOME_HOMIE_DIR%resources\\runtime\\node.exe\" (",
    "  echo OurHome CLI package is incomplete. Reinstall the current portable package. 1>&2",
    "  exit /b 6",
    ")",
    "\"%OURHOME_HOMIE_DIR%resources\\runtime\\node.exe\" \"%OURHOME_HOMIE_DIR%resources\\app\\dist\\server\\cli.js\" %*",
    "exit /b %ERRORLEVEL%",
    "",
  ].join("\r\n"), "utf8");

  for (const name of ["fastify", "@fastify/static", "@fastify/multipart", "better-sqlite3", "selfsigned", "zod", "velopack"]) {
    addPackage(name, root);
  }

  for (const nativeBinding of [
    join(appRoot, "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node"),
    join(appRoot, "node_modules", "velopack", "lib", "native", "velopack_nodeffi_win_x64_msvc.node"),
  ]) {
    if (!existsSync(nativeBinding)) throw new Error(`Required Windows native binding is missing from the pruned runtime: ${nativeBinding}`);
  }

  const size = (path) => {
    if (!existsSync(path)) return 0;
    const stat = statSync(path);
    if (stat.isFile()) return stat.size;
    return readdirSync(path).reduce((total, name) => total + size(join(path, name)), 0);
  };
  const totalBytes = size(payloadRoot);

  mkdirSync(finalRoot, { recursive: true });
  for (const name of ["OurHome.exe", "resources"]) rmSync(join(finalRoot, name), { recursive: true, force: true });
  cpSync(payloadRoot, finalRoot, { recursive: true });
  console.log(`Built native tray host and pruned runtime payload (${totalBytes} bytes before Velopack).`);
} finally {
  assertContained(buildRoot, distRoot);
  rmSync(buildRoot, { recursive: true, force: true });
}
