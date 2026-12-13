import { practiceTeachingBeats } from '../practiceTeaching';

it('teaches switching in Practice after the second creation with a visible picker', () => {
  expect(practiceTeachingBeats(2, true, true)).toEqual(['practice.switch']);
  expect(practiceTeachingBeats(2, true, false)).toEqual([]);
  expect(practiceTeachingBeats(2, false, true)).toEqual([]);
  for (const count of [0, 1, 3, 67]) expect(practiceTeachingBeats(count, true, true)).toEqual([]);
});
