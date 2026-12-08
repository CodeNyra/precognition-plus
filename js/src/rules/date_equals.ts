import { compareDates } from '../core/rule_helpers'

export const date_equals = compareDates((order) => order === 0)
