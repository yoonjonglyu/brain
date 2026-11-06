// src/kernel/event-bus.ts

import { EventEmitter } from 'events';

export type EventCallback<T = any> = (payload: T) => void | Promise<void>;

export class EventBus {
  private _emitter = new EventEmitter();

  constructor() {
    this._emitter.setMaxListeners(50);
  }

  on<T = any>(event: string, handler: EventCallback<T>): () => void {
    this._emitter.on(event, handler);
    return () => this.off(event, handler);
  }

  once<T = any>(event: string, handler: EventCallback<T>): void {
    this._emitter.once(event, handler);
  }

  off(event: string, handler: EventCallback): void {
    this._emitter.off(event, handler);
  }

  emit<T = any>(event: string, payload?: T): boolean {
    return this._emitter.emit(event, payload);
  }

  async emitAsync<T = any>(event: string, payload?: T): Promise<void> {
    const listeners = this._emitter.listeners(event);
    for (const listener of listeners) {
      await (listener as EventCallback<T>)(payload as T);
    }
  }

  clear(): void {
    this._emitter.removeAllListeners();
  }
}

export const globalEventBus = new EventBus();
export default globalEventBus;

