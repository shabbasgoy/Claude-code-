import { contextBridge, ipcRenderer } from 'electron';
import {
  CHANNELS,
  type HubApi,
  type HubState,
  type MailcraftStatus,
  type NavAction,
  type Notices,
  type OpenItemResult,
  type TestNotificationResult,
  type TestOrderResult,
} from '../shared';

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
  getNotices: () => ipcRenderer.invoke(CHANNELS.getNotices) as Promise<Notices>,
  onNotices: (listener) => {
    ipcRenderer.on(CHANNELS.notices, (_event, notices: Notices) => listener(notices));
  },
  openItem: (key: string) => ipcRenderer.invoke(CHANNELS.openItem, key) as Promise<OpenItemResult>,
  testNotification: () => ipcRenderer.invoke(CHANNELS.testNotification) as Promise<TestNotificationResult>,
  runTestOrder: () => ipcRenderer.invoke(CHANNELS.runTestOrder) as Promise<TestOrderResult>,
};

contextBridge.exposeInMainWorld('hub', api);
