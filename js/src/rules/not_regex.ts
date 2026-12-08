import { pcrePasses, textOf } from '../core/rule_helpers'
import type { RuleValidator } from '../core/types'

export const not_regex: RuleValidator = (value, rule) => {
  const text = textOf(value)
  return text !== undefined && pcrePasses(text, rule.params, true)
}
