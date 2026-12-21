// Cost instrumentation. Every paid call is recorded with its units and an
// estimated price; nothing about who read what is recorded. Prices are list
// prices in USD and are estimates: check them against your provider's bill.
import crypto from 'node:crypto';

export const PRICES = {
  // per million tokens
  'claude-input': 4.0,
  'claude-output': 20.0,
  // per million characters
  'openai-tts': 15.0,
  'elevenlabs-tts': 180.0,
  // per GB-month storage and per active reader for hosting (rough small-VM share)
  'hosting-per-reader': 0.05,
};

export const TARGETS = { freePerUserMonth: 0.2, premiumPerUserMonth: 2.0 };

const KEEP_DAYS = 120;

export class Costs {
  constructor(store, { now = () => Date.now() } = {}) {
    this.store = store;
    this.now = now;
  }

  day() {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  async record(kind, units, meta = {}) {
    const usd = estimate(kind, units);
    const day = this.day();
    await this.store.update('costs', { days: {} }, (data) => {
      const d = (data.days[day] ||= { usd: 0, byKind: {} });
      const k = (d.byKind[kind] ||= { usd: 0, units: 0, calls: 0 });
      k.usd = round(k.usd + usd);
      k.units += units;
      k.calls += 1;
      if (meta.premium) d.premiumUsd = round((d.premiumUsd || 0) + usd);
      d.usd = round(d.usd + usd);
      prune(data.days, this.now());
    });
    return usd;
  }

  // Counts distinct active readers per month as salted hashes, so the report
  // can divide by them. It holds no dates or anything about reading.
  async active(readerId) {
    const month = this.day().slice(0, 7);
    const h = crypto.createHash('sha256').update(`${month}:${readerId}`).digest('hex').slice(0, 16);
    const data = await this.store.read('active', { months: {} });
    if (data.months[month]?.includes(h)) return;
    await this.store.update('active', { months: {} }, (d) => {
      const list = (d.months[month] ||= []);
      if (!list.includes(h)) list.push(h);
      for (const m of Object.keys(d.months)) if (m < monthsAgo(this.now(), 4)) delete d.months[m];
    });
  }

  async report() {
    const data = await this.store.read('costs', { days: {} });
    const active = await this.store.read('active', { months: {} });
    const month = this.day().slice(0, 7);
    const months = {};
    for (const [day, d] of Object.entries(data.days)) {
      const m = (months[day.slice(0, 7)] ||= { usd: 0, premiumUsd: 0, byKind: {} });
      m.usd = round(m.usd + d.usd);
      m.premiumUsd = round(m.premiumUsd + (d.premiumUsd || 0));
      for (const [k, v] of Object.entries(d.byKind)) {
        const t = (m.byKind[k] ||= { usd: 0, units: 0, calls: 0 });
        t.usd = round(t.usd + v.usd);
        t.units += v.units;
        t.calls += v.calls;
      }
    }
    const readers = (active.months[month] || []).length;
    const cur = months[month] || { usd: 0, premiumUsd: 0, byKind: {} };
    const hosting = round(readers * PRICES['hosting-per-reader']);
    const perReader = readers ? round((cur.usd + hosting) / readers) : null;
    const basePerReader = readers ? round((cur.usd - cur.premiumUsd + hosting) / readers) : null;
    return {
      month,
      activeReaders: readers,
      apiUsd: cur.usd,
      premiumFeatureUsd: cur.premiumUsd,
      hostingEstimateUsd: hosting,
      perReaderUsd: perReader,
      basePerReaderUsd: basePerReader,
      targets: TARGETS,
      withinFreeTarget: basePerReader === null ? null : basePerReader <= TARGETS.freePerUserMonth,
      withinPremiumTarget: perReader === null ? null : perReader <= TARGETS.premiumPerUserMonth,
      byKind: cur.byKind,
      months,
      days: data.days,
      prices: PRICES,
      note: 'Estimates from list prices. "Premium" features are the deeper AI briefing and natural voice; there are no tiers or limits in this version.',
    };
  }
}

export function estimate(kind, units) {
  if (kind === 'claude-input' || kind === 'claude-output') return (units / 1e6) * PRICES[kind];
  if (kind === 'openai-tts' || kind === 'elevenlabs-tts') return (units / 1e6) * PRICES[kind];
  return 0;
}

function round(n) {
  return Math.round(n * 1e6) / 1e6;
}

function prune(days, now) {
  const cutoff = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  for (const d of Object.keys(days)) if (d < cutoff) delete days[d];
}

function monthsAgo(now, n) {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
}
