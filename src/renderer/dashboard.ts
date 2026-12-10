import type { HubState } from '../shared';

const DESCRIPTIONS: Record<string, string> = {
  website: 'The shop as customers see it',
  admin: 'Quote requests, orders and products',
  xero: 'Invoices and purchase orders',
  stripe: 'Payments',
  mail: 'MailCraft, your mail program',
};

const cards = document.getElementById('cards') as HTMLDivElement;

function render(state: HubState): void {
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

void window.hub.getState().then(render);
