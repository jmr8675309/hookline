import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { AlertStatus, BuoyStatus, HooklineApi, RadarStatus, StormStatus, TropicalStatus } from '../shared/api'

const listen = <T>(channel: string) => (listener: (status: T) => void) => {
  const relay = (_event: IpcRendererEvent, status: T) => listener(status)
  ipcRenderer.on(channel, relay)
  return () => ipcRenderer.removeListener(channel, relay)
}

const api: HooklineApi = {
  listSites: () => ipcRenderer.invoke('sites:list'),
  lastSite: () => ipcRenderer.invoke('site:last'),
  disclaimerAccepted: () => ipcRenderer.invoke('disclaimer:accepted'),
  acceptDisclaimer: () => ipcRenderer.invoke('disclaimer:accept'),
  selectSite: (id) => ipcRenderer.invoke('site:select', id),
  loadView: () => ipcRenderer.invoke('view:load'),
  saveView: (view) => ipcRenderer.invoke('view:save', view),
  loadColors: () => ipcRenderer.invoke('colors:load'),
  saveColors: (colors) => ipcRenderer.invoke('colors:save', colors),
  loadKept: () => ipcRenderer.invoke('kept:load'),
  saveKept: (change) => ipcRenderer.invoke('kept:save', change),
  openColorFile: () => ipcRenderer.invoke('colors:open'),
  saveColorFile: (name, text) => ipcRenderer.invoke('colors:export', name, text),
  getProduct: (scanId, tilt, product) => ipcRenderer.invoke('radar:product', scanId, tilt, product),
  listFrames: (count) => ipcRenderer.invoke('loop:list', count),
  getFrame: (id, product, elevationDeg, far) => ipcRenderer.invoke('loop:frame', id, product, elevationDeg, far),
  getMotion: (id) => ipcRenderer.invoke('loop:motion', id),
  getSatellite: (site, band, atMs) => ipcRenderer.invoke('sky:image', site, band, atMs),
  getFlashes: (site, atMs) => ipcRenderer.invoke('sky:flashes', site, atMs),
  watchAlerts: () => ipcRenderer.invoke('alerts:watch'),
  onAlerts: listen<AlertStatus>('alerts:status'),
  watchTropical: (on) => ipcRenderer.invoke('tropical:watch', on),
  onTropical: listen<TropicalStatus>('tropical:status'),
  watchBuoys: (on) => ipcRenderer.invoke('buoys:watch', on),
  onBuoys: listen<BuoyStatus>('buoys:status'),
  onStorms: listen<StormStatus>('storms:status'),
  onStatus: listen<RadarStatus>('radar:status'),
  connectionBack: () => ipcRenderer.invoke('net:online'),
  systemInfo: () => ipcRenderer.invoke('system:info'),
  savedScans: () => ipcRenderer.invoke('scans:use'),
  clearSavedScans: () => ipcRenderer.invoke('scans:clear'),
  onAbout: listen<void>('about:open'),
  onClosing: listen<void>('page:closing'),
  savedForClosing: () => ipcRenderer.invoke('page:saved'),
}
contextBridge.exposeInMainWorld('hookline', api)
