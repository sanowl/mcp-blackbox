import { TargetsService } from './targets.service';
import { Target } from './target.entity';
import { Trace } from '../traces/trace.entity';

interface Deletion {
  entity: unknown;
  criteria: unknown;
}

function serviceWith(options: { existing?: Partial<Target> | null; affected?: number; failOn?: 'traces' | 'target' } = {}) {
  const deletions: Deletion[] = [];
  let transactions = 0;

  const manager = {
    delete: (entity: unknown, criteria: unknown) => {
      if (options.failOn === 'traces' && entity === Trace) throw new Error('delete traces failed');
      if (options.failOn === 'target' && entity === Target) throw new Error('delete target failed');

      deletions.push({ entity, criteria });
      return Promise.resolve({ affected: entity === Trace ? (options.affected ?? 0) : 1 });
    },
  };

  const repo = {
    findOne: () => Promise.resolve(options.existing === undefined ? { id: 'target-1' } : options.existing),
    manager: {
      transaction: async (work: (m: typeof manager) => Promise<unknown>) => {
        transactions += 1;
        return work(manager);
      },
    },
  } as any;

  return { service: new TargetsService(repo), deletions, counts: () => transactions };
}

describe('TargetsService.remove', () => {
  it('deletes the traces recorded against the target, not just the target', async () => {
    const { service, deletions } = serviceWith({ affected: 12 });

    const removed = await service.remove('target-1');

    expect(deletions.map((d) => d.entity)).toEqual([Trace, Target]);
    expect(removed).toEqual({ id: 'target-1', deletedTraces: 12 });
  });

  it('scopes the trace delete to that target', async () => {
    const { service, deletions } = serviceWith({ affected: 3 });

    await service.remove('target-1');

    expect(deletions[0].criteria).toEqual({ targetId: 'target-1' });
  });

  it('deletes the traces before the target, so nothing is orphaned mid-way', async () => {
    const { service, deletions } = serviceWith();

    await service.remove('target-1');

    expect(deletions[0].entity).toBe(Trace);
    expect(deletions[1].entity).toBe(Target);
  });

  it('does both in one transaction', async () => {
    const { service, counts } = serviceWith();

    await service.remove('target-1');

    expect(counts()).toBe(1);
  });

  it('reports zero when the target had no traces', async () => {
    const { service } = serviceWith({ affected: 0 });
    expect((await service.remove('target-1')).deletedTraces).toBe(0);
  });

  it('raises a 404 for a target that does not exist, and deletes nothing', async () => {
    const { service, deletions } = serviceWith({ existing: null });

    await expect(service.remove('missing')).rejects.toMatchObject({ status: 404 });
    expect(deletions).toEqual([]);
  });

  it('leaves the target in place if its traces could not be deleted', async () => {
    // Otherwise the failure produces exactly the state this is fixing.
    const { service, deletions } = serviceWith({ failOn: 'traces' });

    await expect(service.remove('target-1')).rejects.toThrow('delete traces failed');
    expect(deletions).toEqual([]);
  });

  it('propagates a failure to delete the target rather than reporting success', async () => {
    const { service } = serviceWith({ failOn: 'target' });

    await expect(service.remove('target-1')).rejects.toThrow('delete target failed');
  });
});
