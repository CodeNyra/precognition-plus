import { compareDates } from '../core/rule_helpers'

export const before = compareDates((order) => order < 0)
