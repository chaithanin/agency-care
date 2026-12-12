import { EventsJobs } from '../../src/events/events.jobs';

describe('EventsJobs startup', () => {
  it('does nothing until the evt_* tables exist (no query against tables still being created)', async () => {
    process.env.EVENTS_ENABLED = '1';
    const sender = { runOnce: jest.fn(), scheduleReminders: jest.fn(), scheduleThankYous: jest.fn() };
    const jobs = new EventsJobs(sender as any);
    await jobs.deliver(); await jobs.schedule();
    expect(sender.runOnce).not.toHaveBeenCalled();
    expect(sender.scheduleReminders).not.toHaveBeenCalled();
    const { applyEventsMigrations } = await import('../../src/events/events.migrations');
    await applyEventsMigrations({ $executeRawUnsafe: async () => 0 } as any);
    await jobs.deliver();
    expect(sender.runOnce).toHaveBeenCalledTimes(1);
  });
});
