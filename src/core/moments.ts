import type { Moment } from './types'

/** Everything Level 2 holds, in the order it is offered. */
export const MOMENTS: readonly Moment[] = ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI']
export const isMoment = (id: unknown): id is Moment => MOMENTS.includes(id as Moment)
