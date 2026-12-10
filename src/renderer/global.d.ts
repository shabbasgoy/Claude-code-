import type { HubApi } from '../shared';

declare global {
  interface Window {
    hub: HubApi;
  }
}
