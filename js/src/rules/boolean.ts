import type { RuleValidator } from '../core/types'

// With strict, Laravel only takes true and false.
export const boolean: RuleValidator = (value, rule) =>
  rule.params[0] === 'strict' ? typeof value === 'boolean' : [true, false, 0, 1, '0', '1'].includes(value as never)
