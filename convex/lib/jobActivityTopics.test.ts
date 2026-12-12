import { describe, expect, test } from 'vitest'
import { ACTIVITY_TOPICS, activityTopics } from './jobActivityTopics'
import type { JobActivityAction, JobChange } from './jobActivity'

/**
 * What a line of a job's Activity is about, for Settings → Activity's "What
 * changed" (lib/jobActivityTopics.ts): what its action says, then what each
 * of its changes says, each topic once.
 */

const ACTIONS: Array<JobActivityAction> = [
  'job.create',
  'job.update',
  'job.complete',
  'job.cancel',
  'job.invoice',
  'job.photo.add',
  'job.photo.remove',
  'job.unmatch',
  'payment.record',
  'payment.remove',
  'payment.handOver',
  'recurrence.convert',
  'recurrence.leave',
  'recurrence.stop',
  'membership.handOn',
  'membership.takeOff',
  'bin.delete',
  'bin.restore',
]

const of = (action: JobActivityAction, ...fields: Array<JobChange['field']>) =>
  activityTopics({ action, changes: fields.map((field) => ({ field })) })

describe('what a line is about', () => {
  test('every line that can be written is about something', () => {
    // An edit that changed nothing is never written (recordJobActivity).
    for (const action of ACTIONS.filter((a) => a !== 'job.update')) {
      expect(of(action).length, action).toBeGreaterThan(0)
    }
    expect(of('job.update', 'workOrder')).toEqual(['details'])
  })

  test('its action', () => {
    expect(of('job.create')).toEqual(['booked'])
    expect(of('job.complete')).toEqual(['status'])
    expect(of('job.invoice')).toEqual(['status'])
    expect(of('job.photo.add')).toEqual(['details'])
    expect(of('job.unmatch')).toEqual(['details'])
    expect(of('payment.handOver')).toEqual(['money'])
    expect(of('membership.takeOff')).toEqual(['people'])
    expect(of('bin.restore')).toEqual(['bin'])
    expect(of('recurrence.convert')).toEqual(['recurring'])
  })

  test('a visit cancelled when its Recurring Job stops is a cancel too', () => {
    expect(of('recurrence.stop', 'status')).toEqual(['status', 'recurring'])
  })

  test('each of its changes', () => {
    expect(of('job.update', 'scheduledAt')).toEqual(['moved'])
    expect(of('job.update', 'durationMinutes')).toEqual(['moved'])
    expect(of('job.update', 'lead')).toEqual(['people'])
    expect(of('job.update', 'alsoGoing')).toEqual(['people'])
    expect(of('job.update', 'propertyId')).toEqual(['details'])
    expect(of('job.update', 'jobType')).toEqual(['details'])
    expect(of('job.update', 'price')).toEqual(['money'])
    expect(of('job.update', 'status')).toEqual(['status'])
  })

  test('each topic once, in the order the filter offers them', () => {
    expect(
      of('job.update', 'price', 'scheduledAt', 'durationMinutes', 'jobType'),
    ).toEqual(['moved', 'money', 'details'])
    // A payment that settles the job moves its status too.
    expect(of('payment.record', 'status')).toEqual(['status', 'money'])
    expect(ACTIVITY_TOPICS).toEqual([
      'booked',
      'moved',
      'status',
      'people',
      'money',
      'details',
      'bin',
      'recurring',
      'review',
    ])
  })

  test('a review text is about reviews alone', () => {
    expect(of('review.ask')).toEqual(['review'])
  })
})
