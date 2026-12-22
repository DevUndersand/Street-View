/** Display helpers shared by the Main Menu, Load Game and save cards. */

/** `$1,240` / `-$35` */
export function formatMoney(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  return `${sign}$${Math.abs(Math.round(amount)).toLocaleString('en-US')}`;
}

/** Signed affinity label such as `+3` / `-2` / `0`. */
export function formatAffinity(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

/** Relative time since an epoch-ms timestamp: "just now", "5m ago", "3d ago", "Dec 12". */
export function timeAgo(timestamp: number, now: number = Date.now()): string {
  const diffMinutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (diffMinutes < 1) return 'just now';
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const hours = Math.floor(diffMinutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
