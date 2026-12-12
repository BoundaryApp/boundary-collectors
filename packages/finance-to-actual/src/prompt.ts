import { createInterface } from 'node:readline/promises';

/** The questions the interactive commands ask. Tests answer them from a script. */
export interface Prompter {
  /** Returns the index of the chosen option. */
  choose(question: string, options: string[]): Promise<number>;
  /** Returns the answer, or `initial` for an empty one. */
  text(question: string, initial: string): Promise<string>;
  confirm(question: string): Promise<boolean>;
  /** Prints a line of context. */
  say(line: string): void;
}

/** A prompter on the terminal. */
export function readlinePrompter(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Prompter & { close(): void } {
  const rl = createInterface({ input, output });
  return {
    async choose(question, options) {
      output.write(`${question}\n${options.map((o, i) => `  ${i + 1}. ${o}`).join('\n')}\n`);
      for (;;) {
        const answer = (await rl.question('Choice [1]: ')).trim();
        const n = answer === '' ? 1 : Number(answer);
        if (Number.isInteger(n) && n >= 1 && n <= options.length) return n - 1;
        output.write(`Enter a number from 1 to ${options.length}.\n`);
      }
    },
    async text(question, initial) {
      const answer = (await rl.question(`${question}${initial ? ` [${initial}]` : ''}: `)).trim();
      return answer === '' ? initial : answer;
    },
    async confirm(question) {
      return /^y(es)?$/i.test((await rl.question(`${question} [y/N]: `)).trim());
    },
    say(line) {
      output.write(`${line}\n`);
    },
    close() {
      rl.close();
    },
  };
}
