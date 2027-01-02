/** The cable speeds a link may have, with the colour each is drawn in. */
export const SPEED_COLORS: Record<string, string> = {
  '100 MbE': '#94a3b8', // slate-400
  '1 GbE': '#3b82f6', // blue-500
  '2.5 GbE': '#22c55e', // green-500
  '10 GbE': '#a855f7', // purple-500
  '40 GbE': '#f97316', // orange-500
  '100 GbE': '#ef4444', // red-500
};

export const LINK_SPEEDS: readonly string[] = Object.keys(SPEED_COLORS);

export const WIRELESS_STANDARDS = ['Wi-Fi 4', 'Wi-Fi 5', 'Wi-Fi 6', 'Wi-Fi 6E', 'Wi-Fi 7', '4G LTE', '5G'] as const;

/** The colour of each wireless standard. */
export const WIRELESS_COLORS: Record<string, string> = {
  'Wi-Fi 4': '#94a3b8',
  'Wi-Fi 5': '#60a5fa',
  'Wi-Fi 6': '#22d3ee',
  'Wi-Fi 6E': '#a78bfa',
  'Wi-Fi 7': '#f472b6',
  '4G LTE': '#f59e0b',
  '5G': '#34d399',
};
