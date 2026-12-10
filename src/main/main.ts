import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  BaseWindow,
  Menu,
  WebContentsView,
  app,
  ipcMain,
  session,
  shell,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
import { APP_NAME, CHANNELS, type HubState, type MailcraftStatus, type NavAction } from '../shared';
import { errorPageUrl } from './error-page';
import {
  DEFAULT_CONTROL_PORT,
  controlKeyPath,
  executableCandidates,
  openMailcraft,
  settingsDir,
} from './mailcraft';
import { decideNavigation, decidePopup, type ServiceHosts } from './navigation';
import { singleFlight } from './single-flight';
import { TABS, layout, tabById, type SiteTab, type Tab } from './tabs';
import { plainUserAgent } from './user-agent';

const CHROME_HEIGHT = 48;
const PRELOAD = path.join(__dirname, 'preload.js');

let window: BaseWindow | undefined;
let chrome: WebContentsView | undefined;
const pages = new Map<string, WebContentsView>();
/** The program's own pages; only these may send it commands. */
const trusted = new Set<WebContents>();
let activeId = TABS[0]!.id;

function openOutside(url: string): void {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') void shell.openExternal(url);
  } catch {
    // Not an address: nothing to open.
  }
}

/** Keeps a signed-in tab, and any window it opens, on its own service. */
function guard(contents: WebContents, service: ServiceHosts): void {
  const check = (event: { preventDefault(): void }, url: string): void => {
    const decision = decideNavigation(service, url);
    if (decision === 'stay') return;
    event.preventDefault();
    if (decision === 'external') openOutside(url);
  };
  contents.on('will-navigate', (event, url) => check(event, url));
  contents.on('will-redirect', (event, url) => check(event, url));
  contents.setWindowOpenHandler(({ url }) => {
    const decision = decidePopup(service, url);
    if (decision === 'window') {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 800, autoHideMenuBar: true } };
    }
    if (decision === 'external') openOutside(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (child) => guard(child.webContents, service));
}

function prepareSession(partition: string): void {
  const ses = session.fromPartition(partition);
  ses.setUserAgent(plainUserAgent(ses.getUserAgent()));
  ses.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write' || permission === 'fullscreen');
  });
}

function createSitePage(tab: SiteTab): WebContentsView {
  const view = new WebContentsView({
    webPreferences: { partition: tab.partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const contents = view.webContents;
  guard(contents, tab);
  contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    // -3 is a load the page itself replaced; not a failure.
    if (isMainFrame && code !== -3) void contents.loadURL(errorPageUrl(tab.label, url || tab.url, description));
  });
  void contents.loadURL(tab.url);
  return view;
}

function createLocalPage(page: string): WebContentsView {
  const view = new WebContentsView({
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const contents = view.webContents;
  trusted.add(contents);
  contents.once('destroyed', () => trusted.delete(contents));
  contents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openOutside(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  void contents.loadFile(path.join(__dirname, page));
  return view;
}

function pageFor(tab: Tab): WebContentsView {
  let view = pages.get(tab.id);
  if (!view) {
    view = tab.kind === 'site' ? createSitePage(tab) : createLocalPage(tab.page);
    pages.set(tab.id, view);
    window?.contentView.addChildView(view);
    for (const event of ['did-navigate', 'did-navigate-in-page', 'did-start-loading', 'did-stop-loading'] as const) {
      view.webContents.on(event as 'did-stop-loading', () => {
        if (tab.id === activeId) sendState();
      });
    }
  }
  return view;
}

function currentState(): HubState {
  const tab = tabById(activeId);
  const contents = pages.get(activeId)?.webContents;
  const browsable = tab?.kind === 'site';
  return {
    tabs: TABS.map(({ id, label, kind }) => ({ id, label, kind })),
    activeId,
    browsable,
    canGoBack: browsable && (contents?.navigationHistory.canGoBack() ?? false),
    canGoForward: browsable && (contents?.navigationHistory.canGoForward() ?? false),
    loading: browsable && (contents?.isLoading() ?? false),
  };
}

function sendState(): void {
  const state = currentState();
  for (const contents of trusted) {
    if (!contents.isDestroyed()) contents.send(CHANNELS.state, state);
  }
}

function arrange(): void {
  if (!window || !chrome) return;
  const [width = 0, height = 0] = window.getContentSize();
  const boxes = layout({ width, height }, CHROME_HEIGHT);
  chrome.setBounds(boxes.chrome);
  for (const [id, view] of pages) {
    view.setBounds(boxes.page);
    view.setVisible(id === activeId);
  }
}

function selectTab(id: string): void {
  const tab = tabById(id);
  if (!tab) return;
  activeId = id;
  // A Mail page that is only now being created asks for MailCraft itself once it has loaded.
  const mailPageWasOpen = pages.has('mail');
  const view = pageFor(tab);
  arrange();
  view.webContents.focus();
  sendState();
  if (id === 'mail' && mailPageWasOpen) void showMailcraft();
}

function navigate(action: NavAction): void {
  const tab = tabById(activeId);
  const contents = pages.get(activeId)?.webContents;
  if (!tab || tab.kind !== 'site' || !contents) return;
  if (action === 'back') contents.navigationHistory.goBack();
  else if (action === 'forward') contents.navigationHistory.goForward();
  else if (action === 'reload') contents.reload();
  else if (action === 'home') void contents.loadURL(tab.url);
  else if (decideNavigation(tab, contents.getURL()) === 'stay') openOutside(contents.getURL());
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function runMailcraft(): Promise<MailcraftStatus> {
  const port = Number(process.env.SLINGIN_HUB_MAILCRAFT_PORT) || DEFAULT_CONTROL_PORT;
  const keyFile = controlKeyPath(settingsDir(process.platform, process.env, homedir()), port, process.platform);
  try {
    return await openMailcraft({
      port,
      readKey: async () => {
        try {
          return (await readFile(keyFile, 'utf8')).trim() || null;
        } catch {
          return null;
        }
      },
      candidates: executableCandidates(process.platform, process.env),
      exists,
      launch: (executable, args) => {
        const child = spawn(executable, args, { detached: true, stdio: 'ignore' });
        child.on('error', () => undefined);
        child.unref();
      },
    });
  } catch (error) {
    return { state: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}

/** Opens MailCraft and tells the Mail page how it went. Clicks while it is opening share one attempt. */
const showMailcraft = singleFlight(async (): Promise<MailcraftStatus> => {
  const tell = (status: MailcraftStatus): void => {
    const mailPage = pages.get('mail')?.webContents;
    if (mailPage && !mailPage.isDestroyed()) mailPage.send(CHANNELS.mailcraft, status);
  };
  tell({ state: 'opening' });
  const status = await runMailcraft();
  tell(status);
  return status;
});

function buildMenu(): void {
  const mac = process.platform === 'darwin';
  const tabItems: MenuItemConstructorOptions[] = TABS.map((tab, index) => ({
    label: tab.label,
    accelerator: `CmdOrCtrl+${index + 1}`,
    click: () => selectTab(tab.id),
  }));
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...tabItems,
        { type: 'separator' },
        { label: 'Back', accelerator: mac ? 'Cmd+[' : 'Alt+Left', click: () => navigate('back') },
        { label: 'Forward', accelerator: mac ? 'Cmd+]' : 'Alt+Right', click: () => navigate('forward') },
        { label: 'Reload This Tab', accelerator: 'CmdOrCtrl+R', click: () => navigate('reload') },
        { label: 'Tab Home', accelerator: 'CmdOrCtrl+Shift+H', click: () => navigate('home') },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => zoom(1) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-1) },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => zoom(0) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function zoom(step: -1 | 0 | 1): void {
  const contents = pages.get(activeId)?.webContents;
  if (!contents) return;
  contents.setZoomLevel(step === 0 ? 0 : Math.max(-3, Math.min(3, contents.getZoomLevel() + step * 0.5)));
}

function fromOwnPage(sender: WebContents): boolean {
  return trusted.has(sender);
}

function createWindow(): void {
  window = new BaseWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    backgroundColor: '#14161a',
  });
  chrome = new WebContentsView({
    webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  trusted.add(chrome.webContents);
  chrome.webContents.on('will-navigate', (event) => event.preventDefault());
  chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.contentView.addChildView(chrome);
  void chrome.webContents.loadFile(path.join(__dirname, 'chrome.html'));

  window.on('resize', arrange);
  window.on('closed', () => {
    window = undefined;
    chrome = undefined;
    pages.clear();
    trusted.clear();
  });
  selectTab(activeId);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setName(APP_NAME);
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  ipcMain.handle(CHANNELS.getState, (event) => (fromOwnPage(event.sender) ? currentState() : undefined));
  ipcMain.on(CHANNELS.select, (event, id: unknown) => {
    if (fromOwnPage(event.sender) && typeof id === 'string') selectTab(id);
  });
  ipcMain.on(CHANNELS.nav, (event, action: unknown) => {
    if (fromOwnPage(event.sender) && typeof action === 'string') navigate(action as NavAction);
  });
  ipcMain.handle(CHANNELS.openMailcraft, (event) => (fromOwnPage(event.sender) ? showMailcraft() : undefined));

  void app.whenReady().then(() => {
    for (const tab of TABS) if (tab.kind === 'site') prepareSession(tab.partition);
    // An installed app carries its own icon; run from source, the Dock would show Electron's.
    if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(path.join(__dirname, 'icon.png'));
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (!window) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
