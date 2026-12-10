import { badgeText, type HubState, type NavAction } from '../shared';

const tabsEl = document.getElementById('tabs') as HTMLDivElement;
const buttons: Record<NavAction, HTMLButtonElement> = {
  back: document.getElementById('back') as HTMLButtonElement,
  forward: document.getElementById('forward') as HTMLButtonElement,
  reload: document.getElementById('reload') as HTMLButtonElement,
  home: document.getElementById('home') as HTMLButtonElement,
  external: document.getElementById('external') as HTMLButtonElement,
};
const shortcutKey = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl+';

function render(state: HubState): void {
  if (tabsEl.childElementCount !== state.tabs.length) {
    tabsEl.replaceChildren(
      ...state.tabs.map((tab, index) => {
        const button = document.createElement('button');
        button.className = 'tab';
        button.type = 'button';
        button.dataset.id = tab.id;
        button.setAttribute('role', 'tab');
        const label = document.createElement('span');
        label.textContent = tab.label;
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.hidden = true;
        const hint = document.createElement('kbd');
        hint.textContent = `${shortcutKey}${index + 1}`;
        button.append(label, badge, hint);
        button.addEventListener('click', () => window.hub.select(tab.id));
        return button;
      }),
    );
  }
  for (const button of tabsEl.querySelectorAll<HTMLButtonElement>('.tab')) {
    const tab = state.tabs.find((candidate) => candidate.id === button.dataset.id);
    button.setAttribute('aria-selected', String(button.dataset.id === state.activeId));
    const count = state.badges[button.dataset.id ?? ''] ?? 0;
    const text = badgeText(count);
    const badge = button.querySelector<HTMLSpanElement>('.badge');
    if (badge) {
      badge.textContent = text;
      badge.hidden = text === '';
    }
    if (tab) button.setAttribute('aria-label', text ? `${tab.label}, ${count} waiting` : tab.label);
  }
  buttons.back.disabled = !state.canGoBack;
  buttons.forward.disabled = !state.canGoForward;
  buttons.reload.disabled = !state.browsable;
  buttons.home.disabled = !state.browsable;
  buttons.external.disabled = !state.browsable;
  buttons.reload.classList.toggle('busy', state.loading);
}

for (const [action, button] of Object.entries(buttons) as Array<[NavAction, HTMLButtonElement]>) {
  button.addEventListener('click', () => window.hub.nav(action));
}

window.hub.onState(render);
void window.hub.getState().then(render);
