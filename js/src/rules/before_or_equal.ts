import { compareDates } from '../core/rule_helpers'

export const before_or_equal = compareDates((order) => order <= 0)
