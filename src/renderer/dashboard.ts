import { badgeText, type HubState, type Notices, type NoticeItem, type WatchState } from '../shared';

const DESCRIPTIONS: Record<string, string> = {
  website: 'The shop as customers see it',
  admin: 'Quote requests, orders and products',
  xero: 'Invoices and purchase orders',
  stripe: 'Payments',
  mail: 'MailCraft, your mail program',
};

const cards = document.getElementById('cards') as HTMLDivElement;
const watchEl = document.getElementById('watch') as HTMLDivElement;
const watchOpen = document.getElementById('watch-open') as HTMLButtonElement;
const itemsEl = document.getElementById('items') as HTMLUListElement;
const itemsNote = document.getElementById('items-note') as HTMLParagraphElement;
const newCount = document.getElementById('new-count') as HTMLSpanElement;
const testButton = document.getElementById('test-alert') as HTMLButtonElement;
const testResult = document.getElementById('test-result') as HTMLParagraphElement;

const SETTINGS = 'System Settings › Notifications › Slingin Equipment HUB';

function renderCards(state: HubState): void {
  if (cards.childElementCount > 0) return;
  cards.replaceChildren(
    ...state.tabs
      .filter((tab) => tab.id !== 'dashboard')
      .map((tab) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'card';
        const title = document.createElement('strong');
        title.textContent = tab.label;
        const text = document.createElement('span');
        text.textContent = DESCRIPTIONS[tab.id] ?? '';
        button.append(title, text);
        button.addEventListener('click', () => window.hub.select(tab.id));
        return button;
      }),
  );
}

function watchText(watch: WatchState, waiting: number): string {
  if (watch.state === 'starting') return 'Checking MailCraft for new website emails…';
  if (watch.state === 'watching') {
    return waiting === 0
      ? 'Watching MailCraft for quote requests and orders. Nothing is waiting.'
      : 'Watching MailCraft for quote requests and orders.';
  }
  const stale = waiting > 0 ? ' The list below is from the last time it could look.' : '';
  if (watch.reason === 'not-running') {
    return `Not watching: the hub cannot reach MailCraft, so it cannot see new mail. Open MailCraft from here. If MailCraft is already open, quit it first, then press the button.${stale}`;
  }
  return `Not watching: ${watch.message}. The hub will try again shortly.${stale}`;
}

function when(receivedAt: string): string {
  const date = new Date(receivedAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

function itemRow(item: NoticeItem): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'item';
  row.dataset.kind = item.kind;
  const kind = document.createElement('span');
  kind.className = 'kind';
  kind.textContent = item.kind === 'order' ? 'Order' : 'Quote';
  const title = document.createElement('strong');
  title.textContent = item.title;
  const time = document.createElement('time');
  time.dateTime = item.receivedAt;
  time.textContent = when(item.receivedAt);
  const detail = document.createElement('span');
  detail.className = 'detail';
  detail.textContent = item.detail;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'secondary';
  open.textContent = 'Open';
  open.setAttribute('aria-label', `Open ${item.title}, ${item.detail}`);
  open.addEventListener('click', () => {
    open.disabled = true;
    itemsNote.textContent = '';
    void window.hub.openItem(item.key).then((result) => {
      open.disabled = false;
      if (result.state === 'mail-closed') {
        itemsNote.textContent = 'MailCraft was closed, so it is being started. Press Open again in a moment.';
      } else if (result.state === 'failed') {
        itemsNote.textContent = `MailCraft could not open that email: ${result.message}`;
      }
    });
  });
  row.append(kind, title, time, open, detail);
  return row;
}

function renderNotices(notices: Notices): void {
  const waiting = notices.items.length;
  watchEl.dataset.state = notices.watch.state;
  watchEl.textContent = watchText(notices.watch, waiting);
  watchOpen.hidden = !(notices.watch.state === 'off' && notices.watch.reason === 'not-running');
  newCount.textContent = badgeText(waiting);
  newCount.hidden = waiting === 0;
  itemsEl.replaceChildren(...notices.items.map(itemRow));
}

watchOpen.addEventListener('click', () => {
  watchOpen.disabled = true;
  void window.hub.openMailcraft().then((status) => {
    watchOpen.disabled = false;
    if (status.state === 'not-found') {
      itemsNote.textContent = 'MailCraft is not installed on this computer. The Mail tab says where the hub looked.';
    } else if (status.state === 'error') {
      itemsNote.textContent = `MailCraft could not be opened: ${status.message}`;
    } else {
      itemsNote.textContent = '';
    }
  });
});

testButton.addEventListener('click', () => {
  testButton.disabled = true;
  testResult.textContent = 'Sending…';
  void window.hub.testNotification().then((result) => {
    testButton.disabled = false;
    switch (result.state) {
      case 'shown':
        testResult.textContent = `Sent. A banner should have appeared, and it stays in Notification Centre. If nothing appeared, look in ${SETTINGS}.`;
        break;
      case 'sent':
        testResult.textContent = `Sent, but the computer has not said whether it was shown. If nothing appeared, look in ${SETTINGS}.`;
        break;
      case 'unsupported':
        testResult.textContent = 'This computer cannot show notifications from the hub.';
        break;
      case 'failed':
        testResult.textContent = `The computer refused the notification: ${result.message}. On a Mac, notifications only work from the installed app, not when the hub is run with npm start.`;
        break;
    }
  });
});

window.hub.onNotices(renderNotices);
void window.hub.getNotices().then(renderNotices);
void window.hub.getState().then(renderCards);
