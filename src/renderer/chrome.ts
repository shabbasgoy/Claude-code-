import { badgeText, shortcutDigit, type HubState, type NavAction } from '../shared';

const tabsEl = document.getElementById('tabs') as HTMLDivElement;
const buttons: Record<NavAction, HTMLButtonElement> = {
  back: document.getElementById('back') as HTMLButtonElement,
  forward: document.getElementById('forward') as HTMLButtonElement,
  reload: document.getElementById('reload') as HTMLButtonElement,
  home: document.getElementById('home') as HTMLButtonElement,
  external: document.getElementById('external') as HTMLButtonElement,
};
const shortcutKey = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl+';
const strip = document.querySelector('.strip') as HTMLElement;

/**
 * How far the strip can be squeezed when the tabs do not fit beside the buttons:
 * 0 shows everything; 1 drops the shortcut hints; 2 also narrows the tabs;
 * 3 also drops the name on the left; 4, the last resort, shortens the tab names.
 */
const TIGHTEST_FIT = 4;

/** Squeezes the strip just enough for the tabs to fit, so a tab can never lie over a button. */
function fit(): void {
  for (let level = 0; level <= TIGHTEST_FIT; level += 1) {
    strip.dataset.fit = String(level);
    if (tabsEl.scrollWidth <= tabsEl.clientWidth) return;
  }
}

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
        button.append(label, badge);
        // Only the first nine tabs have a number key.
        const digit = shortcutDigit(index);
        if (digit) {
          const hint = document.createElement('kbd');
          hint.textContent = `${shortcutKey}${digit}`;
          button.append(hint);
        }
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
  // A count appearing or growing makes its tab wider.
  fit();
}

for (const [action, button] of Object.entries(buttons) as Array<[NavAction, HTMLButtonElement]>) {
  button.addEventListener('click', () => window.hub.nav(action));
}

window.addEventListener('resize', fit);
window.hub.onState(render);
void window.hub.getState().then(render);
