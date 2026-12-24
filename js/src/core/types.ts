export interface ClientRule {
  rule: string
  params: string[]
  message: string
  // Every message of an app's rule class that has more than one, by key.
  messages?: Record<string, string>
  // Laravel runs it on empty fields too.
  implicit?: boolean
}

export type SizeType = 'string' | 'numeric' | 'array' | 'file'

export interface FieldSchema {
  rules: ClientRule[]
  server: boolean
  nullable: boolean
  type: SizeType
  sometimes?: boolean
  depends?: string[]
  // The server's answer can change while the values don't.
  fresh?: boolean
  // rules() read the input, so the rules may have changed since the server sent them.
  varies?: boolean
}

export type ValidationSchema = Record<string, FieldSchema>

export interface RuleContext {
  field: FieldSchema
  other(path: string): unknown
}

// true passes, and false fails with the rule's message. A rule with more than one message can return the key of the one to show.
export type RuleValidator = (value: unknown, rule: ClientRule, context: RuleContext) => boolean | string

export type RuleValidators = Record<string, RuleValidator>

export type FieldResult = { message: string | null; server: boolean }

