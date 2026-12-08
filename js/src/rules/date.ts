import { isoDate } from '../core/rule_helpers'
import type { RuleValidator } from '../core/types'

export const date: RuleValidator = (value) => isoDate(value).length > 0
