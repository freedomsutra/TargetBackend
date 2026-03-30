const { getDayOfWeek } = require('../routes/schedules');

describe('Schedules route utilities', () => {
  test('getDayOfWeek should return correct weekday in UTC', () => {
    // 2026-03-26 is Thursday
    expect(getDayOfWeek('2026-03-26')).toBe('thursday');
    // 2026-12-31 is Thursday
    expect(getDayOfWeek('2026-12-31')).toBe('thursday');
    // 2027-01-01 is Friday
    expect(getDayOfWeek('2027-01-01')).toBe('friday');
  });

  test('getDayOfWeek should be robust across timezone boundaries', () => {
    // using the same date should still resolve correctly across local timezone differences
    expect(getDayOfWeek('2026-03-29')).toBe('sunday');
  });
});
