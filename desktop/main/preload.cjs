/* global require */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { contextBridge, ipcRenderer } = require("electron");

const updateChannels = Object.freeze({
  getState: "ourhome:update:get-state",
  check: "ourhome:update:check",
  download: "ourhome:update:download",
  installAndRestart: "ourhome:update:install",
  state: "ourhome:update:state",
});

const updates = Object.freeze({
  getState: () => ipcRenderer.invoke(updateChannels.getState),
  check: () => ipcRenderer.invoke(updateChannels.check),
  download: () => ipcRenderer.invoke(updateChannels.download),
  installAndRestart: () => ipcRenderer.invoke(updateChannels.installAndRestart),
  subscribe: (listener) => {
    if (typeof listener !== "function") return () => {};
    const handler = (_event, snapshot) => listener(snapshot);
    ipcRenderer.on(updateChannels.state, handler);
    return () => ipcRenderer.removeListener(updateChannels.state, handler);
  },
});

contextBridge.exposeInMainWorld("ourHomeDesktop", Object.freeze({ updates }));
