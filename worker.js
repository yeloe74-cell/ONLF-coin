// src/auth.ts
async function verifyInitData(initData, botToken, maxAgeSec = 86400, nowMs = Date.now()) {
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash)
    return { ok: false, reason: "missing hash" };
  params.delete("hash");
  const checkString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join(`
`);
  const enc = new TextEncoder;
  const secretKey = await crypto.subtle.importKey("raw", enc.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const secret = await crypto.subtle.sign("HMAC", secretKey, enc.encode(botToken));
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(checkString));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== hash)
    return { ok: false, reason: "bad hash" };
  const authDate = Number(params.get("auth_date") ?? 0);
  if (!authDate || nowMs / 1000 - authDate > maxAgeSec)
    return { ok: false, reason: "expired" };
  try {
    return { ok: true, user: JSON.parse(params.get("user") ?? "{}") };
  } catch {
    return { ok: false, reason: "bad user json" };
  }
}

// src/repo.ts
function emptyDb() {
  return { users: new Map, ledger: [], referrals: [], taskCompletions: [], stakes: [], signals: [], idempotency: new Map };
}

class InMemoryRepository {
  db = emptyDb();
  async load() {
    return this.db;
  }
  async save(db) {
    this.db = db;
  }
}

// src/d1.ts
var TABLES = [
  "users",
  "spin_state",
  "active_days",
  "ledger_transactions",
  "referrals",
  "task_completions",
  "stakes",
  "signals",
  "idempotency_keys"
];

class D1Repository {
  d1;
  constructor(d1) {
    this.d1 = d1;
  }
  q(sql, ...v) {
    return this.d1.prepare(sql).bind(...v);
  }
  async rows(sql) {
    return (await this.d1.prepare(sql).all()).results;
  }
  async load() {
    const db = emptyDb();
    const [users, spin, days, ledger, refs, tasks, stakes, signals, idem] = await Promise.all([
      this.rows("SELECT * FROM users"),
      this.rows("SELECT * FROM spin_state"),
      this.rows("SELECT * FROM active_days ORDER BY date"),
      this.rows("SELECT * FROM ledger_transactions ORDER BY at, id"),
      this.rows("SELECT * FROM referrals"),
      this.rows("SELECT * FROM task_completions"),
      this.rows("SELECT * FROM stakes"),
      this.rows("SELECT * FROM signals"),
      this.rows("SELECT * FROM idempotency_keys")
    ]);
    const spinBy = new Map(spin.map((s) => [s.user_id, s]));
    const daysBy = new Map;
    for (const d of days) {
      const a = daysBy.get(d.user_id) ?? [];
      a.push(d.date);
      daysBy.set(d.user_id, a);
    }
    for (const r of users) {
      const s = spinBy.get(r.id);
      const u = {
        id: r.id,
        telegramId: r.telegram_id,
        username: r.username ?? "",
        hz: r.hz,
        hzUpgrades: r.hz_upgrades,
        balance: r.balance,
        power: r.power,
        lastPowerAdAt: r.last_power_ad_at,
        powerUpdatedAt: r.power_updated_at,
        miningStartedAt: r.mining_started_at,
        claimReadyAt: r.claim_ready_at,
        streakDay: r.streak_day,
        lastStreakDate: r.last_streak_date,
        freezes: r.freezes,
        spinDate: s?.date ?? null,
        spinsUsed: s?.spins_used ?? 0,
        adSpinsUsed: s?.ad_spins_used ?? 0,
        spinTickets: s?.spin_tickets ?? 0,
        skinTrialUntil: s?.skin_trial_until ?? null,
        referredBy: r.referred_by,
        hasMined: !!r.has_mined,
        activeDates: daysBy.get(r.id) ?? [],
        dailyDate: r.daily_date ?? null,
        dailyMines: r.daily_mines ?? 0,
        dailyPowerAds: r.daily_power_ads ?? 0,
        totalMines: r.total_mines ?? 0,
        lifetimeEarned: r.lifetime_earned ?? 0,
        lastMiningStartDate: r.last_mining_start_date ?? null,
        coinRefillDate: r.coin_refill_date ?? null,
        createdAt: r.created_at
      };
      db.users.set(u.id, u);
    }
    db.ledger = ledger.map((r) => ({
      id: r.id,
      userId: r.user_id,
      delta: r.delta,
      balanceAfter: r.balance_after,
      reason: r.reason,
      ref: r.ref,
      at: r.at
    }));
    db.referrals = refs.map((r) => ({
      id: r.id,
      referrerId: r.referrer_id,
      refereeId: r.referee_id,
      status: r.status,
      paidAt: r.paid_at
    }));
    db.taskCompletions = tasks.map((r) => ({ userId: r.user_id, taskId: r.task_id, date: r.date, at: r.at }));
    db.stakes = stakes.map((r) => ({
      id: r.id,
      userId: r.user_id,
      amount: r.amount,
      days: r.days,
      apy: r.apy,
      startedAt: r.started_at,
      unlockAt: r.unlock_at,
      status: r.status
    }));
    db.signals = signals.map((r) => ({ userId: r.user_id, type: r.type, hash: r.hash, firstSeenAt: r.first_seen_at }));
    for (const r of idem)
      db.idempotency.set(r.key, JSON.parse(r.result_json));
    return db;
  }
  async save(db) {
    const st = TABLES.map((t) => this.q(`DELETE FROM ${t}`));
    for (const u of db.users.values()) {
      st.push(this.q(`INSERT INTO users (id,telegram_id,username,hz,hz_upgrades,balance,power,
        last_power_ad_at,power_updated_at,mining_started_at,claim_ready_at,streak_day,
        last_streak_date,freezes,referred_by,has_mined,created_at,lifetime_earned,
        last_mining_start_date,coin_refill_date,daily_date,daily_mines,daily_power_ads,total_mines)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, u.id, u.telegramId, u.username, u.hz, u.hzUpgrades, u.balance, u.power, u.lastPowerAdAt, u.powerUpdatedAt, u.miningStartedAt, u.claimReadyAt, u.streakDay, u.lastStreakDate, u.freezes, u.referredBy, u.hasMined ? 1 : 0, u.createdAt, u.lifetimeEarned ?? 0, u.lastMiningStartDate, u.coinRefillDate, u.dailyDate, u.dailyMines, u.dailyPowerAds, u.totalMines));
      st.push(this.q(`INSERT INTO spin_state (user_id,date,spins_used,ad_spins_used,spin_tickets,skin_trial_until)
        VALUES (?,?,?,?,?,?)`, u.id, u.spinDate, u.spinsUsed, u.adSpinsUsed, u.spinTickets, u.skinTrialUntil));
      for (const d of u.activeDates)
        st.push(this.q("INSERT INTO active_days (user_id,date) VALUES (?,?)", u.id, d));
    }
    for (const l of db.ledger)
      st.push(this.q("INSERT INTO ledger_transactions (id,user_id,delta,balance_after,reason,ref,at) VALUES (?,?,?,?,?,?,?)", l.id, l.userId, l.delta, l.balanceAfter, l.reason, l.ref, l.at));
    for (const r of db.referrals)
      st.push(this.q("INSERT INTO referrals (id,referrer_id,referee_id,status,paid_at) VALUES (?,?,?,?,?)", r.id, r.referrerId, r.refereeId, r.status, r.paidAt));
    for (const t of db.taskCompletions)
      st.push(this.q("INSERT INTO task_completions (user_id,task_id,date,at) VALUES (?,?,?,?)", t.userId, t.taskId, t.date, t.at));
    for (const s of db.stakes)
      st.push(this.q("INSERT INTO stakes (id,user_id,amount,days,apy,started_at,unlock_at,status) VALUES (?,?,?,?,?,?,?,?)", s.id, s.userId, s.amount, s.days, s.apy, s.startedAt, s.unlockAt, s.status));
    for (const s of db.signals)
      st.push(this.q("INSERT INTO signals (user_id,type,hash,first_seen_at) VALUES (?,?,?,?)", s.userId, s.type, s.hash, s.firstSeenAt));
    for (const [k, v] of db.idempotency)
      st.push(this.q("INSERT INTO idempotency_keys (key,result_json,at) VALUES (?,?,?)", k, JSON.stringify(v), Date.now()));
    await this.d1.batch(st);
  }
}

// src/config.ts
var CONFIG = {
  miningIntervalMs: 6 * 60 * 60 * 1000,
  startPowerCost: 25,
  maxPower: 100,
  startPower: 100,
  adPowerGain: 25,
  adPowerCooldownMs: 4 * 60 * 60 * 1000,
  powerRegenPerHour: 1,
  powerRegenIntervalMs: 60 * 60 * 1000,
  coinRefillPower: 25,
  coinRefillPricePerHz: 0.8,
  coinRefillPerDay: 1,
  hzStart: 10,
  hzCap: 100,
  hzOverflowCoinPerHz: 25,
  hzUpgradeCost: 250,
  hzUpgradeMax: 60,
  streakRewards: [5, 10, 15, 20, 30, 40, 100],
  streakDay7Hz: 10,
  streakBonus: {
    goodWeekActiveDays: 5,
    tiers: [
      { goodWeeks: 12, bonusRate: 0.05 },
      { goodWeeks: 24, bonusRate: 0.1 }
    ]
  },
  risk: {
    appealWindowDays: 14,
    enforcementEnabled: false,
    banThreshold: 70,
    manualThreshold: 40,
    signalWeights: [
      { type: "wallet", weight: 50, minAccounts: 3 },
      { type: "device", weight: 40, minAccounts: 3 },
      { type: "claim_cluster", weight: 30, minAccounts: 2 },
      { type: "session_timing", weight: 20, minAccounts: 1 },
      { type: "device_profile", weight: 10, minAccounts: 2 },
      { type: "ip", weight: 10, minAccounts: 5 }
    ]
  },
  referralTiers: [
    { upTo: 10, hz: 5, coin: 50 },
    { upTo: 20, hz: 3, coin: 20 },
    { upTo: 100, hz: 1, coin: 10 }
  ],
  referralActiveDays: 3,
  spinFreePerDay: 3,
  spinAdPerDay: 1,
  spinRequiresMiningStart: true,
  stakingMinAmount: 1000,
  stakingPerkMinAmount: 1000,
  stakingPerkSpins: 1,
  spinPrizes: [
    { kind: "coin", amount: 10, weight: 35 },
    { kind: "coin", amount: 20, weight: 25 },
    { kind: "coin", amount: 30, weight: 12 },
    { kind: "power", amount: 25, weight: 10 },
    { kind: "coin", amount: 50, weight: 6 },
    { kind: "mystery", amount: 0, weight: 6 },
    { kind: "try_again", amount: 0, weight: 5 },
    { kind: "coin", amount: 250, weight: 1 }
  ],
  stakingPlans: [
    { days: 30, apy: 0.2 },
    { days: 90, apy: 0.45 }
  ],
  earlyUnstakePenaltyRate: 0.05,
  airdrop: {
    basis: "lifetime_earned",
    eligibilityActiveDays: 14
  },
  tasks: [
    { id: "daily_mine_3", kind: "daily", reward: 20, target: 3, metric: "mines" },
    { id: "daily_power_ad_2", kind: "daily", reward: 10, target: 2, metric: "powerAds" },
    { id: "daily_social_x", kind: "daily", reward: 5, target: 1, metric: "social" },
    { id: "once_join_channel", kind: "once", reward: 50, target: 1, metric: "manual" },
    { id: "once_join_group", kind: "once", reward: 30, target: 1, metric: "manual" },
    { id: "once_connect_wallet", kind: "once", reward: 50, target: 1, metric: "manual" },
    { id: "once_first_mine", kind: "once", reward: 20, target: 1, metric: "minesTotal" }
  ]
};

// src/service.ts
class GameError extends Error {
}
var day = (ms) => new Date(ms).toISOString().slice(0, 10);
var weekKey = (dateStr) => {
  const ms = Date.parse(dateStr + "T00:00:00Z");
  const dow = (new Date(ms).getUTCDay() + 6) % 7;
  return day(ms - dow * 86400000);
};
function classifyRiskScore(score) {
  if (score >= CONFIG.risk.banThreshold)
    return "ban_candidate";
  if (score >= CONFIG.risk.manualThreshold)
    return "manual";
  return "pass";
}
var seq = 0;
var uid = (p) => `${p}_${Date.now().toString(36)}_${(++seq).toString(36)}`;

class MyrquaService {
  repo;
  rng;
  constructor(repo, rng = Math.random) {
    this.repo = repo;
    this.rng = rng;
  }
  async withDb(fn) {
    const db = await this.repo.load();
    const out = fn(db);
    await this.repo.save(db);
    return out;
  }
  user(db, id) {
    const u = db.users.get(id);
    if (!u)
      throw new GameError("user not found");
    return u;
  }
  credit(db, u, delta, reason, now, ref = null, earned) {
    if (delta === 0)
      return;
    u.balance += delta;
    u.lifetimeEarned = (u.lifetimeEarned ?? 0) + (earned ?? (delta > 0 ? delta : 0));
    if (u.balance < 0)
      throw new GameError("insufficient balance");
    db.ledger.push({ id: uid("led"), userId: u.id, delta, balanceAfter: u.balance, reason, ref, at: now });
  }
  gainHz(db, u, hz, reason, now) {
    const room = Math.max(0, CONFIG.hzCap - u.hz);
    const applied = Math.min(room, hz);
    u.hz += applied;
    const overflow = hz - applied;
    if (overflow > 0)
      this.credit(db, u, overflow * CONFIG.hzOverflowCoinPerHz, `${reason}_overflow`, now);
    return { applied, overflow };
  }
  recordActiveDay(u, now) {
    const d = day(now);
    if (!u.activeDates.includes(d))
      u.activeDates.push(d);
  }
  touchDaily(u, now) {
    const d = day(now);
    if (u.dailyDate !== d) {
      u.dailyDate = d;
      u.dailyMines = 0;
      u.dailyPowerAds = 0;
    }
    this.recordActiveDay(u, now);
  }
  streakBonusFor(u, now) {
    const byWeek = new Map;
    for (const d of u.activeDates) {
      const wk = weekKey(d);
      if (!byWeek.has(wk))
        byWeek.set(wk, new Set);
      byWeek.get(wk).add(d);
    }
    let goodWeeks = 0;
    for (const days of byWeek.values())
      if (days.size >= CONFIG.streakBonus.goodWeekActiveDays)
        goodWeeks++;
    let bonusRate = 0;
    for (const t of CONFIG.streakBonus.tiers)
      if (goodWeeks >= t.goodWeeks)
        bonusRate = t.bonusRate;
    const nextTier = CONFIG.streakBonus.tiers.find((t) => goodWeeks < t.goodWeeks) ?? null;
    return {
      activeDaysThisWeek: byWeek.get(weekKey(day(now)))?.size ?? 0,
      goodWeeks,
      bonusRate,
      nextTier
    };
  }
  riskFor(db, u) {
    let score = 0;
    const matched = [];
    for (const w of CONFIG.risk.signalWeights) {
      const hit = db.signals.some((sig) => sig.userId === u.id && sig.type === w.type && new Set(db.signals.filter((x) => x.type === sig.type && x.hash === sig.hash).map((x) => x.userId)).size >= w.minAccounts);
      if (hit) {
        score += w.weight;
        matched.push(w.type);
      }
    }
    return { score, band: classifyRiskScore(score), matchedSignals: matched };
  }
  applyPowerRegen(u, now) {
    if (u.powerUpdatedAt === null || u.powerUpdatedAt === undefined) {
      u.powerUpdatedAt = now;
      return;
    }
    if (u.power >= CONFIG.maxPower) {
      u.powerUpdatedAt = now;
      return;
    }
    const hours = Math.floor((now - u.powerUpdatedAt) / CONFIG.powerRegenIntervalMs);
    if (hours <= 0)
      return;
    u.power = Math.min(CONFIG.maxPower, u.power + hours * CONFIG.powerRegenPerHour);
    u.powerUpdatedAt = u.power >= CONFIG.maxPower ? now : u.powerUpdatedAt + hours * CONFIG.powerRegenIntervalMs;
  }
  idempotent(db, key, fn) {
    if (!key)
      return fn();
    if (db.idempotency.has(key))
      return db.idempotency.get(key);
    const out = fn();
    db.idempotency.set(key, out);
    return out;
  }
  async createUser(telegramId, username, now = Date.now(), referredBy = null) {
    return this.withDb((db) => {
      for (const u of db.users.values())
        if (u.telegramId === telegramId) {
          this.applyPowerRegen(u, now);
          return u;
        }
      const u = {
        id: uid("usr"),
        telegramId,
        username,
        hz: CONFIG.hzStart,
        hzUpgrades: 0,
        balance: 0,
        power: CONFIG.startPower,
        lastPowerAdAt: null,
        powerUpdatedAt: now,
        miningStartedAt: null,
        claimReadyAt: null,
        streakDay: 0,
        lastStreakDate: null,
        freezes: 0,
        spinDate: null,
        spinsUsed: 0,
        adSpinsUsed: 0,
        spinTickets: 0,
        skinTrialUntil: null,
        referredBy,
        hasMined: false,
        activeDates: [],
        dailyDate: null,
        dailyMines: 0,
        dailyPowerAds: 0,
        totalMines: 0,
        lifetimeEarned: 0,
        lastMiningStartDate: null,
        coinRefillDate: null,
        createdAt: now
      };
      db.users.set(u.id, u);
      if (referredBy && db.users.has(referredBy) && referredBy !== u.id)
        db.referrals.push({ id: uid("ref"), referrerId: referredBy, refereeId: u.id, status: "pending", paidAt: null });
      return u;
    });
  }
  async getUser(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.applyPowerRegen(u, now);
      return u;
    });
  }
  async ledger(id) {
    return this.withDb((db) => db.ledger.filter((l) => l.userId === id));
  }
  async getProfile(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.applyPowerRegen(u, now);
      const lifetimeEarned = u.lifetimeEarned ?? db.ledger.filter((l) => l.userId === u.id && l.delta > 0).reduce((sum, l) => sum + l.delta, 0);
      const activeDays = new Set(u.activeDates).size;
      const eligibility = {
        activeDays,
        requiredActiveDays: CONFIG.airdrop.eligibilityActiveDays,
        eligible: activeDays >= CONFIG.airdrop.eligibilityActiveDays
      };
      return {
        ...u,
        activeDates: [...u.activeDates],
        lifetimeEarned,
        eligibility,
        airdrop: { basis: CONFIG.airdrop.basis, lifetimeEarned, ...eligibility },
        streakBonus: this.streakBonusFor(u, now),
        risk: this.riskFor(db, u)
      };
    });
  }
  async recordSignal(id, type, hash, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      if (!type || !hash)
        throw new GameError("signal type and hash required");
      const exists = db.signals.some((x) => x.userId === id && x.type === type && x.hash === hash);
      if (!exists)
        db.signals.push({ userId: id, type, hash, firstSeenAt: now });
      return { recorded: !exists, risk: this.riskFor(db, u) };
    });
  }
  async startMining(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      this.applyPowerRegen(u, now);
      if (u.miningStartedAt !== null)
        throw new GameError("already mining");
      if (u.power < CONFIG.startPowerCost)
        throw new GameError("not enough power");
      u.power -= CONFIG.startPowerCost;
      u.miningStartedAt = now;
      u.claimReadyAt = now + CONFIG.miningIntervalMs;
      u.lastMiningStartDate = day(now);
      return { claimReadyAt: u.claimReadyAt, power: u.power, streakBonus: this.streakBonusFor(u, now) };
    });
  }
  async claimMining(id, now = Date.now(), idemKey) {
    return this.withDb((db) => this.idempotent(db, idemKey && `claim:${id}:${idemKey}`, () => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      if (u.miningStartedAt === null || u.claimReadyAt === null)
        throw new GameError("not mining");
      if (now < u.claimReadyAt)
        throw new GameError("claim not ready");
      const earned = u.hz;
      u.miningStartedAt = null;
      u.claimReadyAt = null;
      u.hasMined = true;
      u.dailyMines++;
      u.totalMines++;
      this.credit(db, u, earned, "mining_claim", now);
      return { earned, balance: u.balance };
    }));
  }
  async collectPowerAd(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      this.applyPowerRegen(u, now);
      if (u.lastPowerAdAt !== null && now - u.lastPowerAdAt < CONFIG.adPowerCooldownMs)
        throw new GameError("power ad cooldown");
      if (u.power >= CONFIG.maxPower)
        throw new GameError("power full");
      u.power = Math.min(CONFIG.maxPower, u.power + CONFIG.adPowerGain);
      u.lastPowerAdAt = now;
      u.dailyPowerAds++;
      return { power: u.power };
    });
  }
  async refillPowerWithCoin(id, now = Date.now(), idemKey) {
    return this.withDb((db) => this.idempotent(db, idemKey && `power_refill:${id}:${idemKey}`, () => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      this.applyPowerRegen(u, now);
      if (u.coinRefillDate === day(now))
        throw new GameError("coin refill already used today");
      if (u.power >= CONFIG.maxPower)
        throw new GameError("power full");
      const cost = Math.round(CONFIG.coinRefillPricePerHz * u.hz);
      if (u.balance < cost)
        throw new GameError("insufficient balance");
      this.credit(db, u, -cost, "power_refill_coin", now);
      u.coinRefillDate = day(now);
      u.power = Math.min(CONFIG.maxPower, u.power + CONFIG.coinRefillPower);
      return { power: u.power, cost, balance: u.balance };
    }));
  }
  async upgradeHz(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      if (u.hzUpgrades >= CONFIG.hzUpgradeMax)
        throw new GameError("upgrade max reached");
      if (u.balance < CONFIG.hzUpgradeCost)
        throw new GameError("insufficient balance");
      this.credit(db, u, -CONFIG.hzUpgradeCost, "hz_upgrade", now);
      u.hzUpgrades++;
      const r = this.gainHz(db, u, 1, "hz_upgrade", now);
      return { hz: u.hz, balance: u.balance, ...r };
    });
  }
  async checkInStreak(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      const today = day(now);
      if (u.lastStreakDate === today)
        throw new GameError("already checked in today");
      const yesterday = day(now - 86400000);
      const twoDaysAgo = day(now - 2 * 86400000);
      if (u.lastStreakDate === yesterday)
        u.streakDay = u.streakDay % 7 + 1;
      else if (u.lastStreakDate === twoDaysAgo && u.freezes > 0) {
        u.freezes--;
        u.streakDay = u.streakDay % 7 + 1;
      } else
        u.streakDay = 1;
      u.lastStreakDate = today;
      const reward = CONFIG.streakRewards[u.streakDay - 1];
      this.credit(db, u, reward, `streak_d${u.streakDay}`, now);
      let hzGain = null;
      if (u.streakDay === 7)
        hzGain = this.gainHz(db, u, CONFIG.streakDay7Hz, "streak_d7", now);
      return { streakDay: u.streakDay, reward, hz: u.hz, balance: u.balance, hzGain, freezes: u.freezes, streakBonus: this.streakBonusFor(u, now) };
    });
  }
  async settleReferrals(now = Date.now()) {
    return this.withDb((db) => {
      const paid = [];
      for (const r of db.referrals) {
        if (r.status !== "pending")
          continue;
        const referee = db.users.get(r.refereeId);
        const referrer = db.users.get(r.referrerId);
        if (!referee || !referrer || !referee.hasMined)
          continue;
        const dates = [...referee.activeDates].sort();
        let consecutive = false;
        for (let i = 0;i + 2 < dates.length; i++) {
          const a = Date.parse(dates[i]), b = Date.parse(dates[i + 1]), c = Date.parse(dates[i + 2]);
          if (b - a === 86400000 && c - b === 86400000) {
            consecutive = true;
            break;
          }
        }
        if (!consecutive)
          continue;
        const alreadyPaid = db.referrals.filter((x) => x.referrerId === r.referrerId && x.status === "paid").length;
        const n = alreadyPaid + 1;
        const tier = CONFIG.referralTiers.find((t) => n <= t.upTo);
        if (!tier) {
          r.status = "revoked";
          continue;
        }
        r.status = "paid";
        r.paidAt = now;
        this.credit(db, referrer, tier.coin, "referral", now, r.id);
        this.gainHz(db, referrer, tier.hz, "referral", now);
        paid.push(r.id);
      }
      return paid;
    });
  }
  async completeTask(id, taskId, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      const task = CONFIG.tasks.find((t) => t.id === taskId);
      if (!task)
        throw new GameError("unknown task");
      const today = day(now);
      const done = db.taskCompletions.some((c) => c.userId === id && c.taskId === taskId && (task.kind === "once" || c.date === today));
      if (done)
        throw new GameError("task already claimed");
      const progress = task.metric === "mines" ? u.dailyMines : task.metric === "powerAds" ? u.dailyPowerAds : task.metric === "minesTotal" ? u.totalMines : task.target;
      if (progress < task.target)
        throw new GameError("task not complete");
      db.taskCompletions.push({ userId: id, taskId, date: today, at: now });
      this.credit(db, u, task.reward, `task:${taskId}`, now);
      return { reward: task.reward, balance: u.balance };
    });
  }
  async claimYoutubeDaily(id, dateStr, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      const done = db.taskCompletions.some((c) => c.userId === id && c.taskId === "daily_youtube_video" && c.date === dateStr);
      if (done) throw new GameError("already claimed today");
      db.taskCompletions.push({ userId: id, taskId: "daily_youtube_video", date: dateStr, at: now });
      this.credit(db, u, 20, "task:daily_youtube_video", now);
      return { reward: 20, balance: u.balance };
    });
  }
  spinsAvailable(db, u, now) {
    const today = day(now);
    if (u.spinDate !== today) {
      u.spinDate = today;
      u.spinsUsed = 0;
      u.adSpinsUsed = 0;
    }
    const perk = db.stakes.some((s) => s.userId === u.id && s.status === "active" && s.amount >= CONFIG.stakingPerkMinAmount) ? CONFIG.stakingPerkSpins : 0;
    return CONFIG.spinFreePerDay + perk + u.adSpinsUsed + u.spinTickets - u.spinsUsed;
  }
  async spin(id, now = Date.now(), idemKey) {
    return this.withDb((db) => this.idempotent(db, idemKey && `spin:${id}:${idemKey}`, () => {
      const u = this.user(db, id);
      this.touchDaily(u, now);
      this.applyPowerRegen(u, now);
      if (CONFIG.spinRequiresMiningStart && u.lastMiningStartDate !== day(now))
        throw new GameError("spin locked: start mining today first");
      if (this.spinsAvailable(db, u, now) <= 0)
        throw new GameError("no spins left");
      u.spinsUsed++;
      const total = CONFIG.spinPrizes.reduce((s, p) => s + p.weight, 0);
      let roll = this.rng() * total;
      let prize = CONFIG.spinPrizes[CONFIG.spinPrizes.length - 1];
      for (const p of CONFIG.spinPrizes) {
        if (roll < p.weight) {
          prize = p;
          break;
        }
        roll -= p.weight;
      }
      let detail = { kind: prize.kind, amount: prize.amount };
      if (prize.kind === "coin")
        this.credit(db, u, prize.amount, "spin", now);
      else if (prize.kind === "power")
        u.power = Math.min(CONFIG.maxPower, u.power + prize.amount);
      else if (prize.kind === "mystery")
        detail = { kind: "mystery", ...this.openMystery(db, u, now) };
      return { ...detail, balance: u.balance, power: u.power, spinsLeft: this.spinsAvailable(db, u, now) };
    }));
  }
  openMystery(db, u, now) {
    const options = ["coin", "power", "spin_tickets", "freeze", "skin_trial"];
    const pick = options[Math.floor(this.rng() * options.length)];
    if (pick === "coin") {
      const amount = 20 + Math.floor(this.rng() * 81);
      this.credit(db, u, amount, "mystery_coin", now);
      return { mystery: pick, amount };
    }
    if (pick === "power") {
      u.power = Math.min(CONFIG.maxPower, u.power + 50);
      return { mystery: pick, amount: 50 };
    }
    if (pick === "spin_tickets") {
      u.spinTickets += 2;
      return { mystery: pick, amount: 2 };
    }
    if (pick === "freeze") {
      u.freezes++;
      return { mystery: pick, amount: 1 };
    }
    u.skinTrialUntil = now + 3 * 86400000;
    return { mystery: pick, amount: 3 };
  }
  async spinAdBonus(id, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      this.spinsAvailable(db, u, now);
      if (u.adSpinsUsed >= CONFIG.spinAdPerDay)
        throw new GameError("ad spin already used today");
      u.adSpinsUsed++;
      return { spinsLeft: this.spinsAvailable(db, u, now) };
    });
  }
  async stake(id, amount, days, now = Date.now(), idemKey) {
    return this.withDb((db) => this.idempotent(db, idemKey && `stake:${id}:${idemKey}`, () => {
      const u = this.user(db, id);
      const plan = CONFIG.stakingPlans.find((p) => p.days === days);
      if (!plan)
        throw new GameError("invalid staking plan (30d or 90d only)");
      if (!(amount > 0))
        throw new GameError("amount must be positive");
      if (amount < CONFIG.stakingMinAmount)
        throw new GameError(`minimum stake is ${CONFIG.stakingMinAmount} coin`);
      if (u.balance < amount)
        throw new GameError("insufficient balance");
      this.credit(db, u, -amount, "stake", now);
      const s = { id: uid("stk"), userId: id, amount, days, apy: plan.apy, startedAt: now, unlockAt: now + days * 86400000, status: "active" };
      db.stakes.push(s);
      return { stake: s, projectedReward: amount * plan.apy * days / 365, balance: u.balance };
    }));
  }
  async claimStake(id, stakeId, now = Date.now(), idemKey) {
    return this.withDb((db) => this.idempotent(db, idemKey && `stake_claim:${id}:${idemKey}`, () => {
      const u = this.user(db, id);
      const s = db.stakes.find((x) => x.id === stakeId && x.userId === id);
      if (!s || s.status !== "active")
        throw new GameError("stake not active");
      if (now < s.unlockAt)
        throw new GameError("stake still locked");
      const reward = s.amount * s.apy * s.days / 365;
      s.status = "claimed";
      this.credit(db, u, s.amount + reward, "stake_claim", now, s.id, reward);
      return { principal: s.amount, reward, balance: u.balance };
    }));
  }
  async unstakeEarly(id, stakeId, now = Date.now()) {
    return this.withDb((db) => {
      const u = this.user(db, id);
      const s = db.stakes.find((x) => x.id === stakeId && x.userId === id);
      if (!s || s.status !== "active")
        throw new GameError("stake not active");
      if (now >= s.unlockAt)
        throw new GameError("stake matured, use claim");
      const penalty = s.amount * CONFIG.earlyUnstakePenaltyRate;
      const back = s.amount - penalty;
      s.status = "unstaked_early";
      this.credit(db, u, back, "stake_unstake_early", now, s.id, 0);
      return { back, penalty, balance: u.balance };
    });
  }
}


// Daily YouTube anti-fake task
const ytDate = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Yangon",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const sha256hex = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map(b=>b.toString(16).padStart(2,"0")).join("");
const normCode = (c) => String(c||"").trim().toUpperCase().replace(/[^A-Z0-9]/g,"");
async function cfgGet(env,k){ if(!env.DB) return null; const r=await env.DB.prepare("SELECT value FROM system_config WHERE key=?").bind(k).first(); return r?.value ?? null; }
async function cfgSet(env,k,v){ await env.DB.prepare("INSERT INTO system_config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k,String(v)).run(); }
const YT_OWNER_IDS = new Set([9020145004,8215052637,9172823250]);
async function setYoutubeDaily(env,b){
  const date = String(b.date||ytDate()), urlv = String(b.url||""), code = normCode(b.code);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^https:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(urlv) || code.length < 4) return {error:"bad date/url/code",status:400};
  await cfgSet(env,"yt_daily_date",date); await cfgSet(env,"yt_daily_url",urlv);
  await cfgSet(env,"yt_daily_code_hash", await sha256hex(date+":"+code));
  return {ok:true,date,url:urlv};
}

// src/worker.ts
var fallback = new MyrquaService(new InMemoryRepository);
var json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type,x-telegram-init-data,idempotency-key", "access-control-allow-methods": "GET,POST,OPTIONS" } });
var worker_default = {
  async fetch(req, env) {
    const service = env.DB ? new MyrquaService(new D1Repository(env.DB)) : fallback;
    const url = new URL(req.url);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type,x-telegram-init-data,idempotency-key", "access-control-allow-methods": "GET,POST,OPTIONS" } });
    if (url.pathname === "/health")
      return json({ ok: true, service: "myrqua-backend", version: "0.1.0" });
    if (url.pathname === "/telegram/setup" && env.TELEGRAM_BOT_TOKEN) {
      const base = "https://myrqua-backend.dmv19865.workers.dev";
      const webApp = "https://f2q8x46z-express-myrqua-backup.apps-6.websson.cloud/";
      const tg = (m, b) => fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${m}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
      const hook = await tg("setWebhook", { url: base + "/telegram/webhook", allowed_updates: ["message"] });
      const menu = await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "Open MYRQUA", web_app: { url: webApp } } });
      return json({ hook: hook.ok, menu: menu.ok });
    }
    if (url.pathname === "/telegram/webhook" && req.method === "POST" && env.TELEGRAM_BOT_TOKEN) {
      const update = await req.json().catch(() => ({}));
      const chatId = update.message?.chat?.id;
      if (chatId) {
        await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text: "🤖 Beep boop! I'm your MYRQUA robot\nI mine Game Coins for you every 6 hours.\nFeed me power, spin my wheel, and let's fill the jar together! 🪙", reply_markup: { inline_keyboard: [[{ text: "🚀 Open MYRQUA", web_app: { url: "https://f2q8x46z-express-myrqua-backup.apps-6.websson.cloud/" } }]] } }) });
      }
      return json({ ok: true });
    }
    if (url.pathname === "/v1/admin/youtube-daily" && req.method === "POST") {
      if (!env.ADMIN_SECRET || req.headers.get("x-admin-secret") !== env.ADMIN_SECRET) return json({error:"forbidden"},403);
      if (!env.DB) return json({error:"no db"},500);
      const b = await req.json().catch(()=>({}));
      const r = await setYoutubeDaily(env,b);
      return json(r, r.status||200);
    }
    try {
      const initData = req.headers.get("x-telegram-init-data") ?? "";
      if (!env.TELEGRAM_BOT_TOKEN)
        return json({ error: "bot token not configured" }, 500);
      const auth = await verifyInitData(initData, env.TELEGRAM_BOT_TOKEN);
      if (!auth.ok || !auth.user)
        return json({ error: "unauthorized", reason: auth.reason }, 401);
      const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      let referredBy = typeof body.referredBy === "string" ? body.referredBy : null;
      if (referredBy && /^\d+$/.test(referredBy) && env.DB) {
        const ref = await env.DB.prepare("SELECT id FROM users WHERE telegram_id = ?").bind(Number(referredBy)).first();
        referredBy = ref?.id ?? null;
      }
      const user = await service.createUser(auth.user.id, auth.user.username ?? "", Date.now(), referredBy);
      const idem = req.headers.get("idempotency-key") ?? undefined;
      switch (`${req.method} ${url.pathname}`) {
        case "GET /v1/me":
          return json(await service.getProfile(user.id));
        case "GET /v1/pool": {
          let distributed = 0, users = 0;
          if (env.DB) {
            const row = await env.DB.prepare("SELECT COUNT(*) AS users, COALESCE(SUM(lifetime_earned),0) AS distributed FROM users").first();
            users = row?.users ?? 0; distributed = row?.distributed ?? 0;
          }
          return json({ pool: 500000000, distributed, left: 500000000 - distributed, users });
        }
        case "POST /v1/mining/start":
          return json(await service.startMining(user.id));
        case "POST /v1/mining/claim":
          return json(await service.claimMining(user.id, Date.now(), idem));
        case "POST /v1/power/ad":
          return json(await service.collectPowerAd(user.id));
        case "POST /v1/power/refill-coin":
          return json(await service.refillPowerWithCoin(user.id, Date.now(), idem));
        case "POST /v1/hz/upgrade":
          return json(await service.upgradeHz(user.id));
        case "POST /v1/streak/checkin":
          return json(await service.checkInStreak(user.id));
        case "POST /v1/tasks/complete": {
          const chats = { "tg-channel": "@MYRQUA_MYQ", "tg-group": "@MYRQUA_Community" };
          const chat = chats[String(body.taskId)];
          if (chat) {
            const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getChatMember?chat_id=${chat}&user_id=${auth.user.id}`).then(x => x.json()).catch(() => null);
            const status = r?.result?.status;
            if (!["member", "administrator", "creator"].includes(status))
              return json({ error: "not_member", message: "Join first, then claim" }, 403);
          }
          return json(await service.completeTask(user.id, String(body.taskId)));
        }
        case "POST /v1/spin":
          return json(await service.spin(user.id, Date.now(), idem));
        case "POST /v1/spin/ad":
          return json(await service.spinAdBonus(user.id));
        case "POST /v1/stake":
          return json(await service.stake(user.id, Number(body.amount), Number(body.days), Date.now(), idem));
        case "POST /v1/stake/claim":
          return json(await service.claimStake(user.id, String(body.stakeId), Date.now(), idem));
        case "POST /v1/stake/unstake":
          return json(await service.unstakeEarly(user.id, String(body.stakeId)));
        case "GET /v1/ledger":
          return json(await service.ledger(user.id));
        case "POST /v1/admin/youtube-daily/owner": {
          if (!YT_OWNER_IDS.has(Number(auth.user.id))) return json({error:"forbidden"},403);
          if (!env.DB) return json({error:"no db"},500);
          const r = await setYoutubeDaily(env,body);
          return json(r, r.status||200);
        }
        case "GET /v1/tasks/youtube-daily": {
          const date = ytDate();
          const [cdate, curl] = [await cfgGet(env,"yt_daily_date"), await cfgGet(env,"yt_daily_url")];
          const claimed = env.DB ? !!(await env.DB.prepare("SELECT 1 AS x FROM task_completions WHERE user_id=? AND task_id='daily_youtube_video' AND date=?").bind(user.id,date).first()) : false;
          const attempts = Number(await cfgGet(env,`yt_attempts:${user.id}:${date}`) || 0);
          return json({ date, url: cdate===date ? curl : null, reward: 20, claimed, attemptsLeft: Math.max(0,5-attempts) });
        }
        case "POST /v1/tasks/youtube-daily/claim": {
          const date = ytDate();
          const [cdate, chash] = [await cfgGet(env,"yt_daily_date"), await cfgGet(env,"yt_daily_code_hash")];
          if (!env.DB || cdate !== date || !chash) return json({error:"no_video_today"},400);
          const akey = `yt_attempts:${user.id}:${date}`;
          const attempts = Number(await cfgGet(env,akey) || 0);
          if (attempts >= 5) return json({error:"too_many_attempts"},429);
          const code = normCode(body.code);
          if (!code || await sha256hex(date+":"+code) !== chash) {
            await cfgSet(env,akey,attempts+1);
            return json({error:"wrong_code",attemptsLeft:Math.max(0,4-attempts)},400);
          }
          return json(await service.claimYoutubeDaily(user.id, date));
        }
        default:
          return json({ error: "not found" }, 404);
      }
    } catch (e) {
      if (e instanceof GameError)
        return json({ error: e.message }, 400);
      return json({ error: "internal" }, 500);
    }
  }
};
export {
  worker_default as default
};
