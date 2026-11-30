import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distRoot = resolve(root, "dist");
const buildOutput = resolve(distRoot, "windows-host-build");
const finalOutput = resolve(distRoot, "windows-host");
const appOutput = resolve(buildOutput, "win-unpacked");
const mustStayInDist = (path) => {
  const rel = relative(distRoot, path);
  if (!rel || rel.startsWith(`..${sep}`) || rel === ".." || resolve(path) !== path)
    throw new Error(`Refusing to clean a path outside the generated dist directory: ${path}`);
};

mustStayInDist(buildOutput);
mustStayInDist(finalOutput);
try {
  if (process.platform !== "win32") {
    throw new Error("O host OurHome para Windows x64 deve ser empacotado em uma máquina Windows.");
  }
  if (process.arch !== "x64") {
    throw new Error("Execute o build do host em Node.js x64 para gerar o ZIP Windows x64.");
  }

  const npmCli = process.env.npm_execpath;
  if (npmCli) execFileSync(process.execPath, [npmCli, "run", "build"], { cwd: root, stdio: "inherit" });
  else execFileSync("npm.cmd", ["run", "build"], { cwd: root, stdio: "inherit", shell: true });

  mkdirSync(join(root, "dist", "server", "migrations"), { recursive: true });
  cpSync(join(root, "server", "migrations"), join(root, "dist", "server", "migrations"), { recursive: true });
  const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.desktop.json"], { cwd: root, stdio: "inherit" });

  const runtimeNode = join(root, "node_modules", "node-win-x64", "bin", "node.exe");
  if (!existsSync(runtimeNode)) throw new Error("O runtime Node.js x64 do sidecar não foi instalado.");
  const electronBuilder = join(root, "node_modules", "electron-builder", "cli.js");
  if (!existsSync(electronBuilder)) throw new Error("electron-builder não está instalado.");

  rmSync(buildOutput, { recursive: true, force: true });
  execFileSync(process.execPath, [
    electronBuilder,
    "--win",
    "--x64",
    "--dir",
    "--config",
    "electron-builder.config.cjs",
  ], { cwd: root, stdio: "inherit" });

  if (!existsSync(join(appOutput, "OurHome.exe"))) {
    throw new Error(`electron-builder produced no launcher at ${join(appOutput, "OurHome.exe")}`);
  }
  if (!existsSync(join(appOutput, "resources", "runtime", "node.exe"))) {
    throw new Error("O build não incluiu o runtime Node.js usado pelo processo servidor.");
  }
  if (!existsSync(join(appOutput, "resources", "app", "dist", "server", "migrations"))) {
    throw new Error("O build não incluiu as migrations ao lado do servidor empacotado.");
  }
  if (!existsSync(join(appOutput, "resources", "app", "dist", "shared", "pantry.js"))) {
    throw new Error("O pacote desktop não incluiu os módulos shared importados pela API local.");
  }
  if (!readdirSync(join(appOutput, "resources", "app", "dist", "server", "migrations")).some((name) => name.endsWith(".sql"))) {
    throw new Error("A pasta de migrations empacotada está vazia.");
  }

  mkdirSync(finalOutput, { recursive: true });
  const releaseStagingDirectories = new Set(["payload", "velopack", ".vpk-tool"]);
  for (const name of readdirSync(finalOutput)) {
    if (!releaseStagingDirectories.has(name))
      rmSync(join(finalOutput, name), { recursive: true, force: true });
  }
  cpSync(appOutput, finalOutput, { recursive: true });
  if (!existsSync(join(finalOutput, "OurHome.exe"))) throw new Error("O staging final não contém OurHome.exe na raiz.");
  console.log(`Windows x64 app ready: ${join(finalOutput, "OurHome.exe")}`);
} finally {
  mustStayInDist(buildOutput);
  rmSync(buildOutput, { recursive: true, force: true });
}
