import type { UserPreferences } from '../types';

/** The electricity rate used until the owner sets one. */
export const DEFAULT_ENERGY = { rate: 0.15, currency: 'USD' };

export const CURRENCIES = ['USD', 'EUR', 'GBP', 'PLN', 'CHF', 'CAD', 'AUD', 'JPY', 'SEK', 'NOK', 'DKK', 'CZK'] as const;

/** The owner's electricity rate per kWh and its currency, else the default. */
export function energyOf(prefs?: UserPreferences): { rate: number; currency: string } {
  const energy = prefs?.energy;
  const rate = typeof energy?.rate === 'number' && Number.isFinite(energy.rate) && energy.rate >= 0 ? energy.rate : DEFAULT_ENERGY.rate;
  const currency = typeof energy?.currency === 'string' && /^[A-Z]{3}$/.test(energy.currency) ? energy.currency : DEFAULT_ENERGY.currency;
  return { rate, currency };
}

/** What a constant draw costs a month (730 hours) at a rate per kWh. */
export function monthlyCost(watts: number, rate: number): number {
  return (watts / 1000) * 730 * rate;
}

export function formatMoney(value: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
}
