import type { MailcraftStatus } from '../shared';

const statusEl = document.getElementById('status') as HTMLDivElement;
const help = document.getElementById('help') as HTMLDivElement;
const looked = document.getElementById('looked') as HTMLUListElement;
const open = document.getElementById('open') as HTMLButtonElement;

function show(status: MailcraftStatus): void {
  open.disabled = status.state === 'opening';
  help.hidden = status.state !== 'not-found';
  statusEl.dataset.state = status.state;
  switch (status.state) {
    case 'opening':
      statusEl.textContent = 'Opening MailCraft…';
      break;
    case 'focused':
      statusEl.textContent = 'MailCraft is open in its own window.';
      break;
    case 'started':
      statusEl.textContent = 'MailCraft is starting in its own window.';
      break;
    case 'not-found':
      statusEl.textContent = 'MailCraft is not installed on this computer.';
      looked.replaceChildren(
        ...status.looked.map((place) => {
          const item = document.createElement('li');
          item.textContent = place;
          return item;
        }),
      );
      break;
    case 'error':
      statusEl.textContent = `MailCraft could not be opened: ${status.message}`;
      break;
  }
}

function openNow(): void {
  show({ state: 'opening' });
  void window.hub.openMailcraft().then(show);
}

open.addEventListener('click', openNow);
window.hub.onMailcraft(show);
// The first time the tab is opened; after that the program does it each time the tab is chosen.
openNow();
