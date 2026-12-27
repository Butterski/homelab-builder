/** "1 node", "3 nodes", "2 boxes" with `many` given. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Megabytes as people say them: 512 is "512 MB", 4096 is "4 GB", 31985 is "31.2 GB". */
export function formatMemory(mb: number): string {
  if (!Number.isFinite(mb) || mb <= 0) return '0 GB';
  if (mb < 1024) return `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
}

/** Disk sizes as drives are sold: 500 is "500 GB", 8000 is "8 TB", 30768 is "30.8 TB". */
export function formatStorage(gb: number): string {
  if (!Number.isFinite(gb) || gb <= 0) return '0 GB';
  if (gb < 1000) return `${Math.round(gb)} GB`;
  return `${Math.round(gb / 100) / 10} TB`;
}
