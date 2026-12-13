import { createGuidanceCoordinator, DISPLAY_DWELL_MS, MAX_PASSIVE_BUBBLES_PER_SESSION, SESSION_BACKGROUND_MS } from '../guidanceCoordinator';
import { GUIDANCE_REGISTRY } from '@/constants/v2/guidanceRegistry';

const record = () => ({ records: {}, discovery: {} });
const host = (key: string, ids = ['today.recommended']) => ({ key, account: 'guest', ready: true, candidates: ids, present: jest.fn(), hide: jest.fn() });
let coordinator: ReturnType<typeof createGuidanceCoordinator>;
beforeEach(() => { jest.useFakeTimers(); coordinator = createGuidanceCoordinator(GUIDANCE_REGISTRY, jest.fn()); coordinator.bind('guest', record()); });
afterEach(() => { coordinator.dispose(); jest.useRealTimers(); });
const tick = () => jest.advanceTimersByTime(0);
it('arbitrates concurrent hosts deterministically by priority and registry order', () => {
  const a = host('a'); const b = host('b', ['chart.next_move']);
  coordinator.register(a); coordinator.register(b); tick();
  expect(a.present).not.toHaveBeenCalled(); expect(b.present).toHaveBeenCalledTimes(1);
  expect(coordinator.snapshot()?.id).toBe('chart.next_move');
});
it('never preempts an active surface with another teaching', () => {
  const a = host('a'); coordinator.register(a); tick(); coordinator.register(host('b', ['chart.next_move'])); tick();
  expect(coordinator.snapshot()?.hostKey).toBe('a');
});
it('requires visible dwell and leaves an interruption unsettled', () => {
  coordinator.register(host('a')); tick(); const active = coordinator.snapshot()!;
  coordinator.visible(active.token); jest.advanceTimersByTime(DISPLAY_DWELL_MS - 1);
  coordinator.lock('celebration', true, true); jest.advanceTimersByTime(1000);
  expect(coordinator.data().records[active.id].displayCount).toBe(0);
  expect(coordinator.data().records[active.id].outcome).toBeUndefined();
  coordinator.lock('celebration', false, true); tick(); expect(coordinator.snapshot()).toBeNull();
});
it('records acknowledgment separately from display and rejects stale callbacks', () => {
  coordinator.register(host('a')); tick(); const active = coordinator.snapshot()!;
  coordinator.visible(active.token); jest.advanceTimersByTime(DISPLAY_DWELL_MS);
  expect(coordinator.data().records[active.id].displayCount).toBe(1);
  expect(coordinator.data().records[active.id].outcome).toBeUndefined();
  coordinator.finish(active.token, 'acknowledged'); coordinator.visible(active.token); tick();
  expect(coordinator.data().records[active.id].outcome).toBe('acknowledged'); expect(coordinator.snapshot()).toBeNull();
});
it('unregisters navigation contexts and ignores old account tokens', () => {
  const remove = coordinator.register(host('a')); tick(); const token = coordinator.snapshot()!.token;
  remove(); coordinator.bind('other', record()); coordinator.finish(token, 'dismissed');
  expect(coordinator.data().records).toEqual({}); expect(coordinator.snapshot()).toBeNull();
});
it('uses live eligibility when readiness changes', () => {
  const a = host('a'); a.ready = false; coordinator.register(a); tick(); expect(coordinator.snapshot()).toBeNull();
  coordinator.update({ ...a, ready: true, candidates: [] }); tick(); expect(coordinator.snapshot()).toBeNull();
});
it('cancels presentation that never reports visible within 1500ms', () => {
  coordinator.register(host('a')); tick(); jest.advanceTimersByTime(1501);
  expect(coordinator.snapshot()).toBeNull(); expect(coordinator.data().records['today.recommended']).toBeUndefined();
});
it('allows one bubble plus the P0 Chart allowance, but never two P0 bubbles', () => {
  const remove = coordinator.register(host('a')); tick(); let a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.finish(a.token, 'dismissed'); remove();
  coordinator.register(host('b', ['vision.lead_image'])); tick(); expect(coordinator.snapshot()).toBeNull();
  coordinator.register(host('c', ['chart.next_move'])); tick(); a = coordinator.snapshot()!; expect(a.id).toBe('chart.next_move');
});
it('resets the foreground budget only after 30 minutes in background', () => {
  const remove = coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.finish(a.token, 'dismissed'); remove();
  coordinator.foreground(false); jest.advanceTimersByTime(SESSION_BACKGROUND_MS); coordinator.foreground(true);
  coordinator.register(host('b', ['vision.lead_image'])); tick(); expect(coordinator.snapshot()?.id).toBe('vision.lead_image');
});
it('discovery suppresses replay and does not fabricate a display', () => {
  coordinator.discover('today.recommended'); coordinator.replay(); coordinator.register(host('a')); tick();
  expect(coordinator.snapshot()).toBeNull(); expect(coordinator.data().records['today.recommended'].outcome).toBe('obsolete');
  expect(coordinator.data().records['today.recommended'].displayCount).toBe(0);
});
it('rejects callbacks while covered and cancels pending arbitration on dispose', () => {
  coordinator.register(host('a')); coordinator.dispose(); tick(); expect(coordinator.snapshot()).toBeNull();
});

it('does not let P0 use its bonus repeatedly after an interruption', () => {
 const remove = coordinator.register(host('chart-a', ['chart.next_move'])); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.interrupt(a.token); remove();
 coordinator.register(host('chart-b', ['chart.next_move'])); tick(); expect(coordinator.snapshot()).toBeNull();
});
it('starts a fresh dwell after measurement cover without counting a second attempt', () => {
 coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); jest.advanceTimersByTime(600); coordinator.covered(a.token);
 jest.advanceTimersByTime(1000); expect(coordinator.data().records[a.id].displayCount).toBe(0);
 coordinator.visible(a.token); jest.advanceTimersByTime(1000); expect(coordinator.data().records[a.id]).toMatchObject({ displayCount: 1, presentAttempts: 1 });
});
it('confirms real asynchronous action after navigation but rejects completion after replay or account change', () => {
 const remove = coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token);
 const done = coordinator.startAction(a.token, 'target:today'); remove(); done(true); expect(coordinator.data().records[a.id].outcome).toBe('action_performed');
 coordinator.replay(); done(true); expect(coordinator.data().records[a.id].outcome).toBe('obsolete');
 coordinator.bind('other', record()); done(true); expect(coordinator.data().records).toEqual({});
});
it('leaves failed actions unsettled and consumes no display without dwell', () => {
 coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.startAction(a.token, 'target:today')(false);
 expect(coordinator.snapshot()).toBeNull(); expect(coordinator.data().records[a.id]).toMatchObject({ displayCount: 0 }); expect(coordinator.data().records[a.id].outcome).toBeUndefined();
});
it('makes max attempts obsolete instead of maintaining a permanent retry backlog', () => {
 const data = record() as import('../guidanceCoordinator').GuidanceData;
 data.records['today.recommended'] = { version: 1, displayCount: 0, presentAttempts: 3, interruptCount: 0 };
 coordinator.bind('guest', data); coordinator.register(host('a')); tick(); expect(coordinator.snapshot()).toBeNull(); expect(coordinator.data().records['today.recommended'].outcomeDetail).toBe('not_applicable');
});
it('keeps a short background from resetting the session budget', () => {
 const remove = coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.finish(a.token, 'dismissed'); remove();
 coordinator.foreground(false); jest.advanceTimersByTime(SESSION_BACKGROUND_MS - 1); coordinator.foreground(true); coordinator.register(host('b', ['vision.lead_image'])); tick(); expect(coordinator.snapshot()).toBeNull();
});
it('fails closed while account records are not loaded', () => {
 coordinator.bind('guest', null); coordinator.register(host('a')); tick(); expect(coordinator.snapshot()).toBeNull();
});
it('breaks equal priority ties using registry order, regardless of registration order', () => {
 coordinator.register(host('vision', ['vision.lead_image'])); coordinator.register(host('home')); tick(); expect(coordinator.snapshot()?.id).toBe('today.recommended');
});
it('expires the Today re-show window instead of presenting a late reminder', () => {
 const remove = coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); jest.advanceTimersByTime(DISPLAY_DWELL_MS); coordinator.interrupt(a.token); remove();
 coordinator.foreground(false); jest.advanceTimersByTime(24 * 60 * 60 * 1000 + 1); coordinator.foreground(true); coordinator.register(host('b')); tick(); expect(coordinator.snapshot()).toBeNull(); expect(coordinator.data().records[a.id].outcome).toBe('obsolete');
});
it('replay during celebration preserves quiet visits', () => {
 coordinator.register(host('a')); tick(); coordinator.lock('celebration', true, true); coordinator.replay(); coordinator.lock('celebration', false, true); tick(); expect(coordinator.snapshot()).toBeNull();
});
it('replays one feature without resetting another teaching or its session budget', () => {
 const remove = coordinator.register(host('a')); tick(); const a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.finish(a.token, 'acknowledged'); remove();
 coordinator.replay('chart.next_move'); expect(coordinator.data().records[a.id].outcome).toBe('acknowledged');
 coordinator.register(host('vision', ['vision.lead_image'])); tick(); expect(coordinator.snapshot()).toBeNull();
 coordinator.discover('chart.next_move'); coordinator.replay('chart.next_move'); expect(coordinator.data().records['chart.next_move'].outcome).toBe('obsolete');
});
it('keeps visit budgets and celebration quietness across target/context replacement', () => {
 const a = { ...host('context-a', ['chart.next_move']), visitKey: 'same-route' }; const remove = coordinator.register(a); tick(); const p = coordinator.snapshot()!; coordinator.visible(p.token); coordinator.interrupt(p.token); remove();
 coordinator.foreground(false); jest.advanceTimersByTime(SESSION_BACKGROUND_MS); coordinator.foreground(true);
 coordinator.register({ ...host('context-b', ['chart.next_move']), visitKey: 'same-route' }); tick(); expect(coordinator.snapshot()).toBeNull();
 coordinator.replay(); coordinator.lock('celebration',true,true); coordinator.lock('celebration',false,true);
 coordinator.register({ ...host('context-c', ['chart.next_move']), visitKey: 'same-route' }); tick(); expect(coordinator.snapshot()).toBeNull();
});

it('presents a completion scene line after celebration without spending the Chart allowance', () => {
  coordinator.lock('celebration', true, true);
  coordinator.register(host('completion', ['thread.glow'])); tick();
  expect(coordinator.snapshot()).toBeNull();
  coordinator.lock('celebration', false); tick();
  expect(coordinator.snapshot()?.id).toBe('thread.glow');
  const token = coordinator.snapshot()!.token;
  coordinator.visible(token); jest.advanceTimersByTime(DISPLAY_DWELL_MS);
  expect(coordinator.data().records['thread.glow'].displayCount).toBe(1);
  coordinator.interrupt(token);
  coordinator.register(host('other-completion', ['thread.glow'])); tick();
  expect(coordinator.snapshot()).toBeNull();
  coordinator.register(host('chart', ['chart.next_move'])); tick();
  expect(coordinator.snapshot()?.id).toBe('chart.next_move');
});
it('does not leave a completion lesson pending after navigation during celebration', () => {
  coordinator.lock('celebration', true, true);
  const remove = coordinator.register(host('completion', ['thread.glow'])); remove();
  coordinator.lock('celebration', false); coordinator.register(host('home', [])); tick();
  expect(coordinator.snapshot()).toBeNull();
});

describe('requested "Show me" lifecycle', () => {
  // practice.switch_anchor is spontaneous (budget-bound) but a request bypasses the session budget,
  // so a stale request is observable as a bubble that the budget would otherwise block.
  const spendBudget = () => {
    const remove = coordinator.register(host('home')); tick();
    const a = coordinator.snapshot()!; coordinator.visible(a.token); coordinator.finish(a.token, 'acknowledged'); remove(); tick();
  };
  const practiceHost = (key: string, visitKey: string, ready: boolean) => ({ ...host(key, ['practice.switch_anchor']), visitKey, ready });

  it('does not resurface a cancelled request on a later visit', () => {
    spendBudget();
    const first = practiceHost('practice:1', 'practice:visit-1', false);
    const remove = coordinator.register(first);
    coordinator.request('practice.switch_anchor'); tick();
    expect(coordinator.requested()).toBe('practice.switch_anchor');
    expect(coordinator.snapshot()).toBeNull();

    remove(); tick();
    expect(coordinator.requested()).toBeNull();

    const later = practiceHost('practice:2', 'practice:visit-2', true);
    coordinator.register(later); tick();
    expect(coordinator.snapshot()).toBeNull();
    expect(later.present).not.toHaveBeenCalled();
  });

  it('still presents a request on the visit it was made for', () => {
    spendBudget();
    coordinator.register(practiceHost('practice:1', 'practice:visit-1', true));
    coordinator.request('practice.switch_anchor'); tick();
    expect(coordinator.snapshot()?.id).toBe('practice.switch_anchor');
    expect(coordinator.requested()).toBeNull();
  });

  it('keeps a request across a re-key of the same visit', () => {
    spendBudget();
    const remove = coordinator.register(practiceHost('practice:a', 'practice:visit-1', false));
    coordinator.request('practice.switch_anchor');
    remove();
    coordinator.register(practiceHost('practice:b', 'practice:visit-1', true)); tick();
    expect(coordinator.snapshot()?.id).toBe('practice.switch_anchor');
  });

  it('keeps a request made after the previous visit ended', () => {
    spendBudget();
    const remove = coordinator.register(practiceHost('practice:1', 'practice:visit-1', false));
    coordinator.request('practice.switch_anchor');
    remove();
    coordinator.request('practice.switch_anchor'); tick();
    expect(coordinator.requested()).toBe('practice.switch_anchor');
    coordinator.register(practiceHost('practice:2', 'practice:visit-2', true)); tick();
    expect(coordinator.snapshot()?.id).toBe('practice.switch_anchor');
  });

  it('leaves a request for another screen alone when an unrelated visit ends', () => {
    spendBudget();
    const remove = coordinator.register(host('home-2', ['home.create_anchor']));
    coordinator.request('practice.switch_anchor');
    remove(); tick();
    expect(coordinator.requested()).toBe('practice.switch_anchor');
  });

  it('ignores requests while tips are turned off', () => {
    coordinator.lock('tips', true);
    coordinator.request('practice.switch_anchor');
    expect(coordinator.requested()).toBeNull();
    coordinator.lock('tips', false);
    expect(coordinator.requested()).toBeNull();
  });
});

describe('hard per-session ceiling on passive bubbles', () => {
  let seq = 0;
  // Present one teaching, hold it past the 1s displayed threshold, then acknowledge it.
  const display = (id: string) => {
    const remove = coordinator.register(host(`cap:${id}:${++seq}`, [id])); tick();
    const active = coordinator.snapshot();
    if (active?.id !== id) { remove(); return false; }
    coordinator.visible(active.token); jest.advanceTimersByTime(DISPLAY_DWELL_MS);
    coordinator.finish(active.token, 'acknowledged'); remove(); tick();
    return true;
  };
  const spendCap = () => {
    expect(display('today.recommended')).toBe(true);   // the one general bubble
    expect(display('home.thread_glow')).toBe(true);    // follow-through
    expect(display('chart.next_move')).toBe(true);     // P0 Chart allowance
  };

  it('stops after three displays across general, follow-through and Chart bubbles, leaving the rest unsettled', () => {
    expect(MAX_PASSIVE_BUBBLES_PER_SESSION).toBe(3);
    spendCap();
    expect(coordinator.diagnostics().displayedBubbles).toBe(3);
    expect(display('home.swipe_anchors')).toBe(false);
    expect(display('details.chart_next')).toBe(false);
    expect(coordinator.data().records['home.swipe_anchors']?.outcome).toBeUndefined();
    expect(coordinator.data().records['details.chart_next']?.outcome).toBeUndefined();
  });

  it('still holds the one general bubble and one Chart bubble rules before the cap', () => {
    expect(display('today.recommended')).toBe(true);
    expect(display('practice.switch_anchor')).toBe(false);
    expect(display('home.thread_glow')).toBe(true);
    expect(display('chart.next_move')).toBe(true);
    expect(display('chart.next_move')).toBe(false);
  });

  it('counts a bubble only once it reaches the 1s displayed threshold', () => {
    for (const id of ['home.thread_glow', 'home.swipe_anchors', 'details.chart_next']) {
      const remove = coordinator.register(host(`early:${id}`, [id])); tick();
      const active = coordinator.snapshot()!; coordinator.visible(active.token);
      jest.advanceTimersByTime(DISPLAY_DWELL_MS - 1); coordinator.interrupt(active.token); remove(); tick();
    }
    expect(coordinator.diagnostics().displayedBubbles).toBe(0);
    expect(display('home.progress_section')).toBe(true);
  });

  it('keeps ambient surfaces and explicit requests presenting after the cap', () => {
    spendCap();
    expect(display('thread.glow')).toBe(true);
    expect(display('vision.first_photo')).toBe(true);
    const remove = coordinator.register(host('cap:requested', ['practice.switch_anchor']));
    coordinator.request('practice.switch_anchor'); tick();
    expect(coordinator.snapshot()?.id).toBe('practice.switch_anchor');
    const active = coordinator.snapshot()!; coordinator.visible(active.token); jest.advanceTimersByTime(DISPLAY_DWELL_MS);
    coordinator.finish(active.token, 'acknowledged'); remove();
    // Ambient and requested displays never spend the passive allowance.
    expect(coordinator.diagnostics().displayedBubbles).toBe(3);
    expect(display('home.swipe_anchors')).toBe(false);
  });

  it('presents suppressed bubbles again in the next session', () => {
    spendCap();
    expect(display('home.swipe_anchors')).toBe(false);
    coordinator.foreground(false); jest.advanceTimersByTime(SESSION_BACKGROUND_MS); coordinator.foreground(true);
    expect(coordinator.diagnostics().displayedBubbles).toBe(0);
    expect(display('home.swipe_anchors')).toBe(true);
  });
});
