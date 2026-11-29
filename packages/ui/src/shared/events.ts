/** Dispatch a bubbling, composed, cancelable CustomEvent from a component. Returns `false` if cancelled. */
export function emit<T>(host: HTMLElement, name: string, detail: T): boolean {
  return host.dispatchEvent(new CustomEvent<T>(name, { detail, bubbles: true, composed: true, cancelable: true }));
}
