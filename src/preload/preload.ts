import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS, type HubApi, type HubState, type MailcraftStatus, type NavAction } from '../shared';

const api: HubApi = {
  getState: () => ipcRenderer.invoke(CHANNELS.getState) as Promise<HubState>,
  onState: (listener) => {
    ipcRenderer.on(CHANNELS.state, (_event, state: HubState) => listener(state));
  },
  select: (id: string) => ipcRenderer.send(CHANNELS.select, id),
  nav: (action: NavAction) => ipcRenderer.send(CHANNELS.nav, action),
  openMailcraft: () => ipcRenderer.invoke(CHANNELS.openMailcraft) as Promise<MailcraftStatus>,
  onMailcraft: (listener) => {
    ipcRenderer.on(CHANNELS.mailcraft, (_event, status: MailcraftStatus) => listener(status));
  },
};

contextBridge.exposeInMainWorld('hub', api);
