import type { GuidanceDefinition, GuidanceId } from '@/constants/v2/guidanceRegistry';
import { AnalyticsEvents, AnalyticsService } from '@/services/AnalyticsService';

export const DISPLAY_DWELL_MS = 1000;
export const PRESENT_WINDOW_MS = 1500;
export const SESSION_BACKGROUND_MS = 30 * 60 * 1000;
/** Hard ceiling on passive bubbles that reach the 1s displayed threshold in one session. */
export const MAX_PASSIVE_BUBBLES_PER_SESSION = 3;
export type GuidanceOutcome = 'dismissed' | 'acknowledged' | 'action_performed' | 'obsolete';
export type GuidanceRecord = {
  version: number; displayCount: number; presentAttempts: number; interruptCount: number;
  firstDisplayedAt?: string; lastDisplayedAt?: string; outcome?: GuidanceOutcome;
  outcomeAt?: string; outcomeDetail?: string; variant?: string;
};
export type GuidancePending = 'vision' | 'chart';
export type DiscoverySignal = GuidanceId | 'thread.explainer_opened' | 'progress.opened' | 'creation.opened' | 'anchor.second_created';
export type GuidanceData = {
  records: Record<string, GuidanceRecord>;
  discovery: Record<string, string>;
  replayedIds?: GuidanceId[];
  hadPracticeBeforeGuidance?: boolean;
  gettingStarted?: { dismissedAt?: string };
};
export type GuidancePresentation = { token: string; id: GuidanceId; hostKey: string; account: string };
export type GuidanceHost = {
  key: string; variant?: string; visitKey?: string; targetRevision?: number | string; account: string; ready: boolean; candidates: readonly string[];
  present: (presentation: GuidancePresentation) => void; hide: (token: string) => void;
};
export const emptyGuidanceRecord = (): GuidanceRecord => ({ version: 1, displayCount: 0, presentAttempts: 0, interruptCount: 0 });
export function settled(record: GuidanceRecord | undefined, def: GuidanceDefinition): boolean {
  return Boolean(record && (record.outcome || ((def.surface === 'whisper' || def.surface === 'scene_line') && record.displayCount > 0) || record.presentAttempts >= def.maxAttempts || (def.maxDisplays && record.displayCount >= def.maxDisplays)));
}

const SIGNAL_OBSOLETES: Partial<Record<DiscoverySignal, readonly GuidanceId[]>> = {
  'thread.explainer_opened': ['home.thread_glow', 'thread.glow', 'progress.levels'],
  'thread.glow': ['home.thread_glow', 'thread.glow', 'progress.levels'],
  'progress.opened': ['home.progress_section', 'home.progress_moved'],
  'creation.opened': ['home.create_anchor'],
};

/** No backlog: every arbitration reads the currently registered, ready contexts. */
export function createGuidanceCoordinator(registry: readonly GuidanceDefinition[], save: (account: string, data: GuidanceData) => void) {
  let account = '';
  let data: GuidanceData = { records: {}, discovery: {} };
  let loaded = false;
  let active: GuidancePresentation | null = null;
  let visible = false;
  let displayed = false;
  let started = false;
  let serial = 0;
  let bubbles = 0;
  // Passive bubbles (any bubble, follow-through and Chart included) displayed this session. Scene lines,
  // whispers and explicit request()s are exempt; suppressed bubbles stay unsettled for the next session.
  let displayedBubbles = 0;
  let activeRequested = false;
  let chartAllowance = false;
  let backgroundAt: number | null = null;
  let foreground = true;
  let requestedId: GuidanceId | null = null;
  // A "Show me" request belongs to the screen visit it was made for. Visits that end without
  // presenting it (navigation, blur, unmount) are recorded here and swept on the next evaluation.
  let requestSerial = 0;
  let requestedAt = 0;
  const departed = new Map<string, { candidates: readonly string[]; at: number }>();
  let pendingStep: GuidancePending | null = null;
  const hosts = new Map<string, GuidanceHost>();
  const visits = new Set<string>();
  // Only pre-visible measurement failures may recover, on a changed target signal.
  const measurements = new Map<string, { hostKey: string; id: GuidanceId; revision: number | string | undefined; selections: number; failed: boolean }>();
  const cancelMeasurement = (key: string) => {
    if (measurements.has(key)) visits.add(key);
    measurements.delete(key);
  };
  const cancelMeasurements = () => { measurements.forEach((_, key) => visits.add(key)); measurements.clear(); };
  const recover = (host: GuidanceHost) => {
    const key = visitKey(host);
    const pending = measurements.get(key);
    if (pending?.failed && pending.selections < 3 && pending.hostKey === host.key && host.ready
      && host.account === account && host.candidates.includes(pending.id)
      && host.targetRevision !== pending.revision && !quiet.has(key) && !locks.size && foreground) {
      pending.failed = false;
      visits.delete(key);
      schedule();
    }
  };
  const quiet = new Set<string>();
  const locks = new Set<string>();
  const listeners = new Set<() => void>();
  let evaluation: ReturnType<typeof setTimeout> | undefined;
  let dwell: ReturnType<typeof setTimeout> | undefined;
  let window: ReturnType<typeof setTimeout> | undefined;
  const emit = () => listeners.forEach(listener => listener());
  const persist = () => save(account, data);
  const rec = (id: string) => data.records[id] ?? (data.records[id] = emptyGuidanceRecord());
  const visitKey = (host: GuidanceHost) => host.visitKey ?? host.key;
  const clearTimers = () => { clearTimeout(dwell); clearTimeout(window); dwell = undefined; window = undefined; };
  const hide = (interrupted: boolean) => {
    if (!active) return;
    const previous = active;
    clearTimers();
    if (interrupted && displayed) { rec(previous.id).interruptCount++; persist(); }
    active = null; visible = false; displayed = false; started = false; activeRequested = false;
    hosts.get(previous.hostKey)?.hide(previous.token);
    emit();
  };
  const measurementFailed = (token: string) => {
    if (active?.token !== token) return;
    const host = hosts.get(active.hostKey);
    const pending = host && measurements.get(visitKey(host));
    if (!started && pending) pending.failed = true;
    hide(true);
    if (host) recover(host);
  };
  const sweepDepartedVisits = () => {
    if (!departed.size) return;
    const cancelled = requestedId !== null && [...departed.values()].some(visit => visit.at >= requestedAt && visit.candidates.includes(requestedId!));
    departed.clear();
    if (cancelled) { requestedId = null; pendingStep = null; emit(); }
  };
  const evaluate = () => {
    evaluation = undefined;
    sweepDepartedVisits();
    if (!loaded || active || locks.size || !foreground) return;
    registry.forEach(def => {
      const record = data.records[def.id];
      const expired = record?.firstDisplayedAt && def.repeatWithinMs && Date.now() - Date.parse(record.firstDisplayedAt) > def.repeatWithinMs;
      if (record && !record.outcome && (record.presentAttempts >= def.maxAttempts || (def.maxDisplays && record.displayCount >= def.maxDisplays) || expired)) {
        Object.assign(record, { outcome: 'obsolete', outcomeAt: new Date().toISOString(), outcomeDetail: 'not_applicable' });
        persist();
      }
    });
    const candidates = [...hosts.values()].filter(host => host.account === account && host.ready && !visits.has(visitKey(host)))
      .flatMap(host => registry.filter(def => host.candidates.includes(def.id) && (requestedId === def.id || !settled(data.records[def.id], def))
        && (def.surface === 'scene_line' || !quiet.has(visitKey(host)))
        && (def.surface !== 'bubble' || requestedId === def.id || displayedBubbles < MAX_PASSIVE_BUBBLES_PER_SESSION)
        && (def.surface === 'scene_line' || def.surface === 'whisper' || def.followThrough || requestedId === def.id || (def.priority === 0 ? !chartAllowance : bubbles < 1))).map(def => ({ host, def })))
      .sort((a, b) => {
        if (requestedId) {
          if (a.def.id === requestedId && b.def.id !== requestedId) return -1;
          if (b.def.id === requestedId && a.def.id !== requestedId) return 1;
        }
        return a.def.priority - b.def.priority || registry.indexOf(a.def) - registry.indexOf(b.def) || a.host.key.localeCompare(b.host.key);
      });
    const next = candidates[0];
    if (!next) return;
    activeRequested = requestedId === next.def.id;
    if (activeRequested) requestedId = null;
    active = { token: `${++serial}`, id: next.def.id, hostKey: next.host.key, account };
    const token = active.token;
    // Reserve the visit. A failed measurement can recover only after a target event.
    const key = visitKey(next.host);
    const previous = measurements.get(key);
    measurements.set(key, { hostKey: next.host.key, id: next.def.id, revision: next.host.targetRevision, selections: (previous?.selections ?? 0) + 1, failed: false });
    visits.add(key);
    window = setTimeout(() => { if (active?.token === token && !visible) measurementFailed(token); }, PRESENT_WINDOW_MS);
    emit();
    next.host.present(active);
  };
  const schedule = () => { if (!evaluation) evaluation = setTimeout(evaluate, 0); };
  const update = (host: GuidanceHost) => {
    hosts.set(host.key, host);
    departed.delete(visitKey(host));
    const pending = measurements.get(visitKey(host));
    if (!host.ready || host.account !== account || (pending && !host.candidates.includes(pending.id))) cancelMeasurement(visitKey(host));
    recover(host);
    if (locks.has('celebration')) quiet.add(visitKey(host));
    if (active?.hostKey === host.key && (!host.ready || host.account !== account || !host.candidates.includes(active.id))) hide(true);
    schedule();
  };
  return {
    snapshot: () => active,
    diagnostics: () => ({ loaded, foreground, locks: [...locks], hosts: [...hosts.values()].map(({ key, ready, candidates }) => ({ key, ready, candidates })), visits: [...visits], quiet: [...quiet], bubbles, chartAllowance, displayedBubbles }),
    data: () => data,
    hasDiscovered: (key: string, signal: DiscoverySignal) => account === key && Boolean(data.discovery[signal]),
    requested: () => requestedId,
    pending: () => pendingStep,
    consumePending: () => { const current = pendingStep; pendingStep = null; return current; },
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    bind: (key: string, value: GuidanceData | null) => {
      if (account !== key) { hide(true); visits.clear(); measurements.clear(); quiet.clear(); bubbles = 0; displayedBubbles = 0; chartAllowance = false; requestedId = null; pendingStep = null; departed.clear(); }
      account = key; loaded = value !== null;
      data = value ?? { records: {}, discovery: {} };
      emit();
      schedule();
    },
    register: (host: GuidanceHost) => {
      update(host);
      return () => {
        if (active?.hostKey === host.key) hide(true);
        cancelMeasurement(visitKey(host));
        const latest = hosts.get(host.key) ?? host;
        // A re-keyed host of the same visit re-registers before the next evaluation and clears this.
        if (requestedId && latest.candidates.includes(requestedId)) departed.set(visitKey(host), { candidates: latest.candidates, at: requestSerial });
        hosts.delete(host.key);
        schedule();
      };
    },
    update,
    visible: (token: string) => {
      if (active?.token !== token || visible || locks.size || !foreground) return;
      visible = true;
      const host = hosts.get(active.hostKey);
      if (host) measurements.delete(visitKey(host));
      clearTimeout(window);
      const presentation = active;
      const def = registry.find(item => item.id === presentation.id)!;
      if (!started) {
        started = true;
        rec(presentation.id).presentAttempts++;
        if (host?.variant) rec(presentation.id).variant = host.variant;
        if (def.surface === 'bubble' && !def.followThrough) {
          if (def.priority === 0) chartAllowance = true;
          else bubbles++;
        }
        persist();
      }
      if (displayed) return;
      dwell = setTimeout(() => {
        if (active?.token !== token || locks.size || !foreground) return;
        displayed = true;
        const record = rec(presentation.id);
        record.displayCount++;
        record.firstDisplayedAt ??= new Date().toISOString();
        record.lastDisplayedAt = new Date().toISOString();
        if (def.surface === 'bubble' && !activeRequested) displayedBubbles++;
        AnalyticsService.track(AnalyticsEvents.TEACHING_SHOWN, { teaching_id: presentation.id, surface: def.surface, host_key: presentation.hostKey, display_count: record.displayCount });
        persist();
      }, DISPLAY_DWELL_MS);
    },
    covered: (token: string) => {
      if (active?.token !== token) return;
      visible = false; clearTimeout(dwell); dwell = undefined;
    },
    finish: (token: string, outcome: GuidanceOutcome, detail?: string) => {
      if (active?.token !== token || !visible || locks.size || !foreground) return;
      const finishedId = active.id;
      const finishedHost = active.hostKey;
      Object.assign(rec(active.id), { outcome, outcomeAt: new Date().toISOString(), outcomeDetail: detail });
      if (outcome === 'dismissed' || outcome === 'acknowledged') {
        AnalyticsService.track(AnalyticsEvents.TEACHING_DISMISSED, { teaching_id: finishedId, host_key: finishedHost, outcome, detail });
      } else if (outcome === 'action_performed') {
        AnalyticsService.track(AnalyticsEvents.TEACHING_ACTION_TAKEN, { teaching_id: finishedId, host_key: finishedHost, detail });
      }
      persist(); hide(false); schedule();
    },
    startAction: (token: string, detail: string) => {
      const origin = active?.token === token && visible ? active : null;
      const record = origin ? rec(origin.id) : null;
      return (success: boolean) => {
        if (!origin || !record || account !== origin.account || data.records[origin.id] !== record) return;
        if (!success) { if (active?.token === token) hide(true); return; }
        // A real operation can finish after navigation/celebration hides its tip.
        // The captured record identity prevents account/replay races.
        Object.assign(record, { outcome: 'action_performed', outcomeAt: new Date().toISOString(), outcomeDetail: detail });
        data.discovery[origin.id] = new Date().toISOString();
        AnalyticsService.track(AnalyticsEvents.TEACHING_ACTION_TAKEN, { teaching_id: origin.id, host_key: origin.hostKey, detail });
        persist(); if (active?.token === token) hide(false); emit(); schedule();
      };
    },
    migrate: (id: GuidanceId) => {
      if (loaded && !data.records[id]) { data.records[id] = { ...emptyGuidanceRecord(), outcome: 'acknowledged', outcomeDetail: 'migrated' }; persist(); }
    },
    interrupt: (token: string, reason?: 'unmeasurable' | 'timeout') => {
      if (reason) { measurementFailed(token); return; }
      if (active?.token === token) {
        const host = hosts.get(active.hostKey);
        if (host) cancelMeasurement(visitKey(host));
        hide(true);
      }
    },
    lock: (key: string, on: boolean, celebration = false) => {
      if (on) {
        locks.add(key);
        cancelMeasurements();
        if (celebration) hosts.forEach(host => quiet.add(visitKey(host)));
        hide(true);
      } else { locks.delete(key); schedule(); }
    },
    foreground: (on: boolean) => {
      if (on === foreground) return;
      foreground = on;
      if (!on) { backgroundAt = Date.now(); cancelMeasurements(); hide(true); }
      else {
        if (backgroundAt !== null && Date.now() - backgroundAt >= SESSION_BACKGROUND_MS) { bubbles = 0; displayedBubbles = 0; chartAllowance = false; }
        backgroundAt = null; schedule();
      }
    },
    discover: (signal: DiscoverySignal) => {
      if (!loaded || data.discovery[signal]) return;
      const now = new Date().toISOString();
      data.discovery[signal] = now;
      if (signal === 'thread.glow' && !data.discovery['thread.explainer_opened']) {
        data.discovery['thread.explainer_opened'] = now;
      }
      const isGuidanceId = registry.some(def => def.id === signal);
      const targets: GuidanceId[] = [
        ...(isGuidanceId ? [signal as GuidanceId] : []),
        ...(SIGNAL_OBSOLETES[signal] ?? []),
      ];
      targets.forEach(targetId => {
        if (!rec(targetId).outcome) {
          Object.assign(rec(targetId), { outcome: 'obsolete', outcomeAt: now, outcomeDetail: 'learned_by_use' });
        }
        if (active?.id === targetId) hide(false);
      });
      persist(); emit(); schedule();
    },
    request: (id: GuidanceId, options?: { pending?: GuidancePending }) => {
      // With tips off nothing may present, so a request would only go stale and resurface later.
      if (!loaded || locks.has('tips')) return;
      if (options?.pending) pendingStep = options.pending;
      requestedId = id;
      requestedAt = ++requestSerial;
      delete data.records[id];
      if (active && active.id !== id) hide(true);
      measurements.forEach((pending, key) => { if (pending.id === id) measurements.delete(key); });
      hosts.forEach(host => {
        visits.delete(visitKey(host));
        quiet.delete(visitKey(host));
      });
      persist();
      emit();
      schedule();
    },
    dismissGettingStarted: () => {
      if (!loaded) return;
      data.gettingStarted = { ...data.gettingStarted, dismissedAt: new Date().toISOString() };
      persist();
      emit();
    },
    replay: (onlyId?: GuidanceId) => {
      data.replayedIds = [...new Set([...(data.replayedIds ?? []), ...(onlyId ? [onlyId] : registry.map(def => def.id))])];
      if (!onlyId && data.gettingStarted) {
        delete data.gettingStarted.dismissedAt;
      }
      if (!onlyId || active?.id === onlyId) hide(true);
      if (onlyId) {
        delete data.records[onlyId];
        measurements.forEach((pending, key) => { if (pending.id === onlyId) measurements.delete(key); });
        hosts.forEach(host => { if (host.candidates.includes(onlyId)) visits.delete(visitKey(host)); });
        if (registry.find(def => def.id === onlyId)?.priority === 0) chartAllowance = false;
      } else {
        data.records = {}; visits.clear(); measurements.clear(); quiet.clear(); bubbles = 0; displayedBubbles = 0; chartAllowance = false; requestedId = null; pendingStep = null; departed.clear();
        if (locks.has('celebration')) hosts.forEach(host => quiet.add(visitKey(host)));
      }
      Object.entries(data.discovery).forEach(([id, at]) => {
        const isGuidanceId = registry.some(def => def.id === id);
        if (isGuidanceId && (!onlyId || id === onlyId)) {
          data.records[id] = { ...emptyGuidanceRecord(), outcome: 'obsolete', outcomeAt: at, outcomeDetail: 'learned_by_use' };
        }
        const mapped = SIGNAL_OBSOLETES[id as DiscoverySignal];
        mapped?.forEach(targetId => {
          if (!onlyId || targetId === onlyId) {
            data.records[targetId] = { ...emptyGuidanceRecord(), outcome: 'obsolete', outcomeAt: at, outcomeDetail: 'learned_by_use' };
          }
        });
      });
      persist(); emit(); schedule();
    },
    dispose: () => { hide(true); clearTimeout(evaluation); evaluation = undefined; hosts.clear(); listeners.clear(); requestedId = null; pendingStep = null; departed.clear(); },
  };
}
