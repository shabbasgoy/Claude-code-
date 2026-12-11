import {
  badgeText,
  type HubState,
  type Notices,
  type NoticeItem,
  type PracticeDocument,
  type PracticeEmail,
  type PracticeStep,
  type TestOrderResult,
  type WatchState,
} from '../shared';

const DESCRIPTIONS: Record<string, string> = {
  website: 'The shop as customers see it',
  admin: 'Quote requests, orders and products',
  xero: 'Invoices and purchase orders',
  stripe: 'Payments',
  mail: 'MailCraft, your mail program',
  claude: 'Ask Claude for help',
  gmail: 'Google Workspace email',
  calendar: 'Meetings and reminders',
  drive: 'Files, Docs and Sheets',
};

const KIND_LABELS: Record<NoticeItem['kind'], string> = {
  quote: 'Quote',
  order: 'Order',
  payment: 'Payment',
  'xero-alert': 'Xero',
};

const cards = document.getElementById('cards') as HTMLDivElement;
const watchEl = document.getElementById('watch') as HTMLDivElement;
const watchOpen = document.getElementById('watch-open') as HTMLButtonElement;
const itemsEl = document.getElementById('items') as HTMLUListElement;
const itemsNote = document.getElementById('items-note') as HTMLParagraphElement;
const newCount = document.getElementById('new-count') as HTMLSpanElement;
const testButton = document.getElementById('test-alert') as HTMLButtonElement;
const testResult = document.getElementById('test-result') as HTMLParagraphElement;
const practiceButton = document.getElementById('run-practice') as HTMLButtonElement;
const practiceResult = document.getElementById('practice-result') as HTMLParagraphElement;
const practiceBox = document.getElementById('practice') as HTMLDivElement;
const practiceSteps = document.getElementById('practice-steps') as HTMLOListElement;
const practicePapers = document.getElementById('practice-papers') as HTMLDivElement;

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
  if (watch.state === 'starting') return 'Checking MailCraft for new emails…';
  if (watch.state === 'watching') {
    const watching = 'Watching MailCraft for website quote requests and orders, Stripe payments and Xero alerts.';
    return waiting === 0 ? `${watching} Nothing is waiting.` : watching;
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
  kind.textContent = KIND_LABELS[item.kind];
  const title = document.createElement('strong');
  title.textContent = item.title;
  if (item.test) {
    row.dataset.practice = 'true';
    const practice = document.createElement('span');
    practice.className = 'practice';
    practice.textContent = 'Practice';
    title.append(' ', practice);
  }
  const time = document.createElement('time');
  time.dateTime = item.receivedAt;
  time.textContent = when(item.receivedAt);
  const detail = document.createElement('span');
  detail.className = 'detail';
  detail.textContent = item.detail;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'secondary';
  // A practice item has no email to open, so opening it only takes it off the list.
  open.textContent = item.test ? 'Mark as opened' : 'Open';
  open.setAttribute('aria-label', `${open.textContent}: ${item.test ? 'practice ' : ''}${item.title}, ${item.detail}`);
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
  if (item.caution) {
    const caution = document.createElement('span');
    caution.className = 'caution';
    caution.textContent = item.caution;
    row.append(caution);
  }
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

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function stepRow(step: PracticeStep): HTMLLIElement {
  const row = el('li', 'step');
  row.dataset.ok = String(step.ok);
  if (step.check) row.dataset.check = 'true';
  const mark = el('span', 'mark', step.ok ? '✓' : '✗');
  mark.setAttribute('aria-hidden', 'true');
  const title = el('strong', '', step.title);
  const outcome = el('span', 'outcome', step.ok ? (step.check ? 'Rule held' : 'Done') : 'Failed');
  const where = el('span', 'where', step.where);
  row.append(mark, title, where, outcome, el('span', 'detail', step.detail));
  return row;
}

function paper(doc: PracticeDocument): HTMLElement {
  const box = el('article', 'paper');
  const head = el('header', '');
  head.append(el('strong', '', `${doc.title} ${doc.number}`), el('span', 'practice', 'Practice'));
  box.append(head, el('p', 'to', `To: ${doc.to}`));
  if (doc.deliverTo) box.append(el('p', 'to', `Deliver to: ${doc.deliverTo.join(', ')}`));
  const table = el('table', '');
  const headRow = el('tr', '');
  for (const heading of ['Qty', 'Code', 'Item', 'Each', 'Amount']) {
    const cell = el('th', '', heading);
    cell.scope = 'col';
    headRow.append(cell);
  }
  const thead = el('thead', '');
  thead.append(headRow);
  const tbody = el('tbody', '');
  for (const line of doc.lines) {
    const tr = el('tr', '');
    tr.append(
      el('td', 'num', String(line.quantity)),
      el('td', '', line.code),
      el('td', '', line.description),
      el('td', 'num', line.unit),
      el('td', 'num', line.amount),
    );
    tbody.append(tr);
  }
  const tfoot = el('tfoot', '');
  for (const total of doc.totals) {
    const tr = el('tr', '');
    const label = el('th', '', total.label);
    label.scope = 'row';
    label.colSpan = 4;
    tr.append(label, el('td', 'num', total.value));
    tfoot.append(tr);
  }
  table.append(thead, tbody, tfoot);
  box.append(table);
  return box;
}

function letter(email: PracticeEmail): HTMLElement {
  const box = el('article', 'paper');
  const head = el('header', '');
  head.append(el('strong', '', email.label), el('span', 'practice', 'Not sent'));
  box.append(head, el('p', 'to', `To: ${email.to}`), el('p', 'to', `Subject: ${email.subject}`), el('pre', '', email.body));
  return box;
}

function renderPractice(result: TestOrderResult): void {
  const failed = result.steps.filter((step) => !step.ok).length;
  practiceResult.textContent = result.ok
    ? `All ${result.steps.length} steps passed. Three practice items are now on the list at the top of this page, and on the Admin, Stripe and Xero tabs. Mark each one as opened to watch the counts go down.`
    : `${failed} of ${result.steps.length} steps failed. The failed ones are marked below.`;
  practiceSteps.replaceChildren(...result.steps.map(stepRow));
  practicePapers.replaceChildren(...result.documents.map(paper), ...result.emails.map(letter));
  practiceBox.hidden = false;
}

practiceButton.addEventListener('click', () => {
  practiceButton.disabled = true;
  practiceResult.textContent = 'Running…';
  void window.hub
    .runTestOrder()
    .then(renderPractice, (error: unknown) => {
      practiceResult.textContent = `The test order could not be run: ${error instanceof Error ? error.message : String(error)}`;
    })
    .finally(() => {
      practiceButton.disabled = false;
    });
});

window.hub.onNotices(renderNotices);
void window.hub.getNotices().then(renderNotices);
void window.hub.getState().then(renderCards);
