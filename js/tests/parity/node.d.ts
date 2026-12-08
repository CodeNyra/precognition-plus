// The bits of Node the parity test uses, since the package doesn't depend on @types/node.
declare module 'node:child_process' {
  export function execFileSync(file: string, args: string[], options: { input: string; encoding: 'utf8'; maxBuffer: number }): string
}

declare const process: { env: Record<string, string | undefined>; versions: Record<string, string | undefined> }
