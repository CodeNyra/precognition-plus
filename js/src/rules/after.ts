import { compareDates } from '../core/rule_helpers'

export const after = compareDates((order) => order > 0)
