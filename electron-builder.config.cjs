/* global module */
module.exports = {
  appId: "com.ourhome.desktop",
  productName: "OurHome",
  executableName: "OurHome",
  asar: false,
  npmRebuild: false,
  directories: {
    output: "dist/windows-host-build",
    buildResources: "desktop/resources",
  },
  files: [
    "dist/public/**/*",
    "dist/shared/**/*",
    "dist/server/**/*",
    "dist/windows-main/**/*",
    "desktop/main/preload.cjs",
    "package.json",
  ],
  extraMetadata: {
    main: "dist/windows-main/desktop/main/main.js",
  },
  extraResources: [
    {
      from: "node_modules/node-win-x64/bin/node.exe",
      to: "runtime/node.exe",
    },
  ],
  win: {
    target: [{ target: "dir", arch: ["x64"] }],
    signAndEditExecutable: false,
  },
};
