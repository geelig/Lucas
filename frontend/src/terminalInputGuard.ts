const dangerous = new Set(['rm', 'mv', 'dd', 'mkfs', 'shutdown', 'reboot', 'halt', 'poweroff']);

export function findHighRiskCommand(input: string): string | undefined {
  for (const part of input.split(/\r\n|\r|\n|&&|\|\||;/)) {
    const command = part.trim().replace(/^(?:sudo|command|builtin)\s+/, '').toLowerCase();
    const name = command.split(/\s+/, 1)[0];
    if (dangerous.has(name)) return part.trim();
  }
  return undefined;
}

export function isMultiLinePaste(input: string): boolean {
  return input.length > 1 && /[\r\n]/.test(input) && input.trim().length > 0;
}
