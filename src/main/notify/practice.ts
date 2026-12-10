import type { HubItem } from './classify';

/**
 * The practice items a test order leaves behind: one for each program the hub
 * watches, so every badge can be seen counting up and back down. They are
 * marked as practice and have no email behind them.
 */
export function practiceItems(run: { customer: string; itemCount: number; paid: string }, at: string): HubItem[] {
  const base = { receivedAt: at, test: true } as const;
  return [
    { ...base, key: `practice:${at}:quote`, kind: 'quote', customer: run.customer, itemCount: run.itemCount },
    { ...base, key: `practice:${at}:payment`, kind: 'payment', customer: run.customer, amount: run.paid },
    { ...base, key: `practice:${at}:xero-alert`, kind: 'xero-alert' },
  ];
}
