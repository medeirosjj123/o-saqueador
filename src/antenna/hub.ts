/** Commands to the antenna and its answers over one wire; anything else that arrives is an event. */
export function createHub(timeoutMs = 20_000) {
  let send: ((raw: string) => unknown) | undefined;
  let next = 0;
  const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  const settle = (id: number) => {
    const found = pending.get(id);
    if (!found) return;
    pending.delete(id);
    clearTimeout(found.timer);
    return found;
  };

  return {
    attach(wire: (raw: string) => unknown) { send = wire; },
    detach() {
      send = undefined;
      for (const id of [...pending.keys()]) settle(id)!.reject(new Error('antenna away'));
    },
    call<T = any>(cmd: string, args: Record<string, unknown>): Promise<T> {
      if (!send) return Promise.reject(new Error('antenna away'));
      const id = ++next;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, { resolve, reject, timer: setTimeout(() => settle(id)?.reject(new Error('antenna timeout')), timeoutMs) });
        send!(JSON.stringify({ id, cmd, ...args }));
      });
    },
    /** Returns the event, if what arrived is one. */
    receive(raw: string): Record<string, any> | undefined {
      const message = JSON.parse(raw);
      if (message.event) return message;
      const found = settle(message.id);
      if (message.ok) found?.resolve(message.result);
      else found?.reject(new Error(message.error));
    },
  };
}
export type Hub = ReturnType<typeof createHub>;
