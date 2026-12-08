import { compareDates } from '../core/rule_helpers'

export const after_or_equal = compareDates((order) => order >= 0)
