import { countDeleted } from './deleted-rows';

describe('countDeleted', () => {
  describe('the [rows, affectedCount] tuple TypeORM returns for a DELETE', () => {
    it('counts the rows, not the tuple', () => {
      expect(countDeleted([[{ id: 'a' }, { id: 'b' }], 2])).toBe(2);
      expect(countDeleted([[{ id: 'a' }], 1])).toBe(1);
    });

    it('is zero when the delete matched nothing, where a bare length would say 2', () => {
      expect(countDeleted([[], 0])).toBe(0);
    });

    it('trusts the returned rows over the reported count', () => {
      // The count is the driver's; the rows are the ones the statement
      // actually named. If they ever disagree, the ids are the evidence.
      expect(countDeleted([[{ id: 'a' }, { id: 'b' }, { id: 'c' }], 99])).toBe(3);
    });
  });

  describe('a plain rows array', () => {
    it('counts the rows', () => {
      expect(countDeleted([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toBe(3);
    });

    it('is zero for no rows', () => {
      expect(countDeleted([])).toBe(0);
    });
  });

  it('is zero for anything that is not an array', () => {
    expect(countDeleted(undefined)).toBe(0);
    expect(countDeleted(null)).toBe(0);
    expect(countDeleted(42)).toBe(0);
    expect(countDeleted({ rowCount: 3 })).toBe(0);
  });
});
