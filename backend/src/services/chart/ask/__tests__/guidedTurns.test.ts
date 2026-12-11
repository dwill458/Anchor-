import { normalizeGuided } from '../guidedTurns';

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
