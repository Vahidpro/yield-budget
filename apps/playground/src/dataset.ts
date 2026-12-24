export interface SyntheticRecord {
  readonly id: number;
  readonly sku: string;
  readonly title: string;
  readonly category: string;
  readonly region: string;
  readonly latencyMs: number;
  readonly revenue: number;
}

const CATEGORIES = [
  "Checkout",
  "Analytics",
  "Search",
  "Media",
  "Auth",
  "Billing",
  "Realtime",
  "Editor",
] as const;

const REGIONS = ["us-east", "eu-west", "ap-south", "me-central", "us-west"] as const;

const ADJECTIVES = [
  "Adaptive",
  "Distributed",
  "Edge",
  "Streaming",
  "Realtime",
  "Serverless",
  "Modular",
  "Resilient",
  "Concurrent",
  "Reactive",
] as const;

const NOUNS = [
  "Pipeline",
  "Gateway",
  "Indexer",
  "Dashboard",
  "Renderer",
  "Worker",
  "Aggregator",
  "Cache",
  "Compiler",
  "Telemetry",
] as const;

export function generateDataset(count: number): SyntheticRecord[] {
  const rows = new Array<SyntheticRecord>(count);
  for (let i = 0; i < count; i++) {
    const adj = ADJECTIVES[i % ADJECTIVES.length]!;
    const noun = NOUNS[(i * 7) % NOUNS.length]!;
    const category = CATEGORIES[(i * 3) % CATEGORIES.length]!;
    const region = REGIONS[(i * 5) % REGIONS.length]!;

    rows[i] = {
      id: i + 1,
      sku: `YB-${String(i + 1).padStart(6, "0")}`,
      title: `${adj} ${noun} #${(i % 997) + 1}`,
      category,
      region,
      latencyMs: 12 + ((i * 29) % 240),
      revenue: 100 + ((i * 53) % 9900),
    };
  }
  return rows;
}

/**
 * Deterministic CPU-intensive matcher/scorer representing heavy dashboard filtering,
 * fuzzy scoring, and token normalization on large datasets.
 */
export function evaluateRecordMatch(record: SyntheticRecord, normalizedQuery: string): boolean {
  // Intentional realistic string normalization + multi-pass scoring work
  const haystack = `${record.sku} ${record.title} ${record.category} ${record.region}`.toLowerCase();
  let checksum = 0;
  for (let i = 0; i < haystack.length; i++) {
    checksum = (checksum * 31 + haystack.charCodeAt(i)) | 0;
  }
  // Keep checksum observable to prevent dead-code elimination
  if (checksum === Number.NaN) return false;
  if (!normalizedQuery) return true;
  return haystack.includes(normalizedQuery);
}
