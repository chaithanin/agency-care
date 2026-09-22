import { GalleryAlarmScheduler } from './gallery-alarm.scheduler';

describe('the 15-minute alarm job', () => {
  const due = [
    { message: { refId: 'a1@t', title: 't', body: 'b', link: '/appointments?appointment=a1' }, recipients: ['booker', 's1'] },
    { message: { refId: 'a2@t', title: 't', body: 'b', link: '/appointments?appointment=a2' }, recipients: ['s2'] },
  ];

  function make(migrationsDone = true) {
    const appointments = { dueAlarms: jest.fn().mockResolvedValue(due) };
    const outbox = { emit: jest.fn().mockImplementation((_k: string, ids: string[]) => Promise.resolve(ids.length)) };
    const prisma = { migrationsDone };
    return { job: new GalleryAlarmScheduler(appointments as never, outbox as never, prisma as never), appointments, outbox, prisma };
  }

  afterEach(() => { delete process.env.APPOINTMENT_ALARM_DISABLED; });

  it('sends each due appointment to its recipients through the outbox', async () => {
    const { job, outbox } = make();
    const r = await job.run(new Date('2026-09-22T06:50:00Z'));
    expect(r).toEqual({ appointments: 2, notices: 3 });
    expect(outbox.emit).toHaveBeenCalledWith('appointment_alarm', ['booker', 's1'], due[0].message);
    expect(outbox.emit).toHaveBeenCalledWith('appointment_alarm', ['s2'], due[1].message);
  });

  it('does nothing when switched off', async () => {
    process.env.APPOINTMENT_ALARM_DISABLED = 'true';
    const { job, appointments } = make();
    await job.everyMinute();
    expect(appointments.dueAlarms).not.toHaveBeenCalled();
  });

  it('waits for the boot-time migrations before its first run', async () => {
    const { job, appointments, prisma } = make(false);
    await job.everyMinute();
    expect(appointments.dueAlarms).not.toHaveBeenCalled();
    prisma.migrationsDone = true;
    await job.everyMinute();
    expect(appointments.dueAlarms).toHaveBeenCalledTimes(1);
  });

  it('never lets one failed run stop the next', async () => {
    const { job, appointments } = make();
    appointments.dueAlarms.mockRejectedValueOnce(new Error('db down'));
    await expect(job.everyMinute()).resolves.toBeUndefined();
    await job.everyMinute();
    expect(appointments.dueAlarms).toHaveBeenCalledTimes(2);
  });
});
