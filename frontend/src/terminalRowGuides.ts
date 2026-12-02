export function terminalRowIsUsed(text: string | null, hasCursor: boolean): boolean {
  return Boolean(text?.trim() || hasCursor);
}

/** Keep unused terminal space completely black instead of drawing empty row guides. */
export function updateTerminalRowGuides(host: HTMLElement) {
  host.querySelectorAll<HTMLElement>('.xterm-rows > div').forEach((row) => {
    const used = terminalRowIsUsed(row.textContent, Boolean(row.querySelector('.xterm-cursor')));
    row.classList.toggle('terminal-row-used', used);
  });
}
