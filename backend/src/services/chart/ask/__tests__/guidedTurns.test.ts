import { computeIntakeSlots, intakeInstructions, normalizeGuided } from '../guidedTurns';

const intake = { kind: 'intake' as const, prior: { startingPoint: 'Renting' }, count: 1 };
const question = {
  question: 'What already helps?',
  chips: ['Savings', 'Income', 'Family'],
  multiSelect: true,
  readyToBuild: false,
};

it('hands off on the fourth turn even if the provider tries to continue', () => {
  const result = normalizeGuided(question, { ...intake, count: 3 });
  expect(result.intake).toMatchObject({
    readyToBuild: true,
    multiSelect: false,
    chips: [],
    extractedContext: intake.prior,
  });
  expect(result.reply).not.toMatch(/[?\n]/);
});

it('rejects duplicate chips, missing options and multiple questions', () => {
  for (const invalid of [
    { chips: ['Income'] },
    { chips: ['Income', 'income', 'Other'] },
    { question: 'What helps? What hurts?' },
  ]) {
    expect(() => normalizeGuided({ ...question, ...invalid }, intake)).toThrow('intake_question');
  }
});

it('rejects a different move, empty results, and a fourth assist question', () => {
  const flow = { kind: 'assist' as const, moveId: 'selected', count: 3 };
  for (const reply of [
    { question: null, saveMoveNote: { moveId: 'other', summaryText: 'Wrong target' } },
    { question: null, saveMoveNote: { moveId: 'selected', summaryText: ' ' } },
    { question: 'One more?', saveMoveNote: null },
  ])
    expect(() => normalizeGuided(reply, flow)).toThrow('assist');
});

it('skips an unnecessary bottleneck question once an actionable starting point and target are known', () => {
  const result = normalizeGuided({
    ...question,
    extractedContext: {targetOutcome:'Buy a home', timeline:'two years', leverage:['Savings','Stable income']},
  }, intake);
  expect(result.intake).toMatchObject({readyToBuild:true, chips:[], multiSelect:false});
  expect(result.context).toContain('Stable income');
});

it('rejects repeated questions on early turns and hands off cleanly if repeated on turn 2+', () => {
  expect(() =>
    normalizeGuided(
      { ...question, question: 'What is your current living situation?' },
      { ...intake, count: 1, priorQuestions: ['What is your current living situation?'] }
    )
  ).toThrow('intake_duplicate_question');

  const handoff = normalizeGuided(
    { ...question, question: 'What already helps you?' },
    { ...intake, count: 2, priorQuestions: ['What already helps you?'] }
  );
  expect(handoff.intake?.readyToBuild).toBe(true);
});

it('injects intention, category, Vision, slots and priorQuestions into intakeInstructions and normalizes chips', () => {
  const slots = computeIntakeSlots({ startingPoint: 'Phones at dinner' }, { hasDetailedVision: true });
  expect(slots.alreadyAskedSlots).toEqual(['startingPoint', 'targetOutcome']);
  expect(slots.remainingSlots).toEqual(['leverage', 'bottleneck']);

  const prompt = intakeInstructions(1, {
    intention: 'I am present with the people I love',
    category: 'relationships',
    vision: { title: 'Warm evenings', description: 'Dinner every night with phones away and real conversation.' },
    ...slots,
    priorQuestions: ['What happens at dinner right now?'],
  });
  expect(prompt).toContain('relationships');
  expect(prompt).toContain('Dinner every night with phones away');
  expect(prompt).toContain('NEVER ask basic questions the Vision already answers');
  expect(prompt).toContain('startingPoint, targetOutcome');
  expect(prompt).toContain('What happens at dinner right now?');

  const normalized = normalizeGuided(
    { ...question, chips: ['easily distracted', 'busy evenings', 'tired after work'] },
    intake
  );
  expect(normalized.intake?.chips).toEqual(['Easily distracted', 'Busy evenings', 'Tired after work']);
});

it('hands off after 2 turns when a detailed Vision already defines the outcome', () => {
  const result = normalizeGuided(
    {
      ...question,
      extractedContext: { leverage: ['Partner is on board'] },
    },
    { ...intake, count: 2, hasDetailedVision: true }
  );
  expect(result.intake?.readyToBuild).toBe(true);
});
