import { askServer, isoDate } from '../core/rule_helpers'
import type { RuleValidator } from '../core/types'

export const date_format: RuleValidator = (value, rule) => (rule.params.includes('Y-m-d') ? isoDate(value).length > 0 : askServer())
