/** `3000`, `:3000`, `localhost:3000/cart` or a whole address. Null: it leads nowhere on this computer. */
export function addressOf(text: string): string | null {
  const said = text.trim();
  if (!said) return null;
  const whole = /^:?\d{2,5}(?=\/|$)/.test(said) ? `http://localhost:${said.replace(/^:/, '')}` : /^https?:\/\//i.test(said) ? said : `http://${said}`;
  try {
    const url = new URL(whole);
    return isHere(url) ? url.href : null;
  } catch {
    return null;
  }
}
export const isHere = ({ protocol, hostname }: URL) => /^https?:$/.test(protocol) && (/^(?:.+\.)?localhost$/.test(hostname) || /^127(?:\.\d+){3}$/.test(hostname) || hostname === '[::1]');
