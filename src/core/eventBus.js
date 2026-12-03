/**
 * eventBus.js
 * シミュレーション側からUI・描画側へ「何が起きたか」を伝える小さなイベント通知。
 * シミュレーションがUIを直接操作しないようにするための仕組み。
 */
export class EventBus {
  constructor() {
    this.listeners = new Map();
  }

  on(eventName, handler) {
    if (!this.listeners.has(eventName)) this.listeners.set(eventName, new Set());
    this.listeners.get(eventName).add(handler);
    return () => this.listeners.get(eventName)?.delete(handler);
  }

  emit(eventName, payload) {
    const handlers = this.listeners.get(eventName);
    if (!handlers) return;
    for (const handler of handlers) handler(payload);
  }
}
