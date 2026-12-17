'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('serviceForge', {
  reportExitState: state => { ipcRenderer.invoke('back-law:state', state).catch(() => {}); },
  units: scope => ipcRenderer.invoke('svc:units', { scope }),
  timers: scope => ipcRenderer.invoke('svc:timers', { scope }),
  detail: (scope, unit) => ipcRenderer.invoke('svc:detail', { scope, unit }),
  unitFile: (scope, unit) => ipcRenderer.invoke('svc:unit-file', { scope, unit }),
  journal: (scope, unit, lines) => ipcRenderer.invoke('svc:journal', { scope, unit, lines }),
  plan: (scope, unit, action) => ipcRenderer.invoke('svc:plan', { scope, unit, action }),
  execute: planId => ipcRenderer.invoke('svc:execute', { planId }),
  audit: () => ipcRenderer.invoke('svc:audit', {}),
  exportReport: (scope, format) => ipcRenderer.invoke('svc:export', { scope, format }),
  meta: () => ipcRenderer.invoke('svc:meta', {}),
});
