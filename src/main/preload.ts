import { contextBridge, ipcRenderer } from "electron";

const api = {
  getState: () => ipcRenderer.invoke("shell:get-state"),
  selectTab: (gameId: string) => ipcRenderer.invoke("shell:select-tab", gameId),
  minimize: () => ipcRenderer.invoke("shell:window-minimize"),
  toggleMode: () => ipcRenderer.invoke("shell:window-toggle-mode"),
  close: () => ipcRenderer.invoke("shell:window-close"),
  captureClipboard: (gameId?: string) =>
    ipcRenderer.invoke("shell:capture-clipboard", gameId),
  setComment: (gameId: string, comment: string) =>
    ipcRenderer.invoke("shell:set-comment", gameId, comment),
  copyWrapup: (payload: string) =>
    ipcRenderer.invoke("shell:copy-wrapup", payload),
  openWrapup: () => ipcRenderer.invoke("shell:open-wrapup"),
  closeWrapup: () => ipcRenderer.invoke("shell:close-wrapup"),
  reloadActive: () => ipcRenderer.invoke("shell:reload-active"),
  parseTranscript: () => ipcRenderer.invoke("shell:parse-transcript"),
  cookiesExample: () => ipcRenderer.invoke("shell:cookies-example"),
  cookiesStatus: () => ipcRenderer.invoke("shell:cookies-status"),
  importCookiesText: (raw: string) =>
    ipcRenderer.invoke("shell:import-cookies-text", raw),
  importLocalStorageText: (raw: string) =>
    ipcRenderer.invoke("shell:import-localstorage-text", raw),
  localStorageStatus: () => ipcRenderer.invoke("shell:localstorage-status"),
  openCookiesDialog: () => ipcRenderer.invoke("shell:open-cookies-dialog"),
  closeCookiesDialog: () => ipcRenderer.invoke("shell:close-cookies-dialog"),
  openSettings: () => ipcRenderer.invoke("shell:open-settings"),
  closeSettings: () => ipcRenderer.invoke("shell:close-settings"),
  setDisabledGames: (ids: string[]) =>
    ipcRenderer.invoke("shell:set-disabled-games", ids),
  setRailHover: (side: "left" | "right", hovered: boolean) =>
    ipcRenderer.invoke("shell:rail-hover", side, hovered),
  reportRailSize: (side: "left" | "right", height: number) =>
    ipcRenderer.invoke("shell:rail-size", side, height),
  onState: (cb: (state: unknown) => void) => {
    const handler = (_: unknown, state: unknown) => cb(state);
    ipcRenderer.on("shell:state", handler);
    return () => ipcRenderer.removeListener("shell:state", handler);
  },
  onAllDone: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on("shell:all-done", handler);
    return () => ipcRenderer.removeListener("shell:all-done", handler);
  },
};

contextBridge.exposeInMainWorld("dle", api);
