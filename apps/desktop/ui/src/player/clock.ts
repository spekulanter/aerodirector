// Where the film is. One clock for the picture, the sound and the timeline.

import { useSyncExternalStore } from 'react';
import type { Rate } from '../film/model.ts';

/** How many times faster than usual the film can be looked through. */
export const SPEEDS = [1, 2, 4, 8] as const;
export type Speed = (typeof SPEEDS)[number];

/** Faster than this the sound is only noise, so nothing is heard. */
const FASTEST_HEARD = 2;
export const isHeard = (speed: Speed) => speed <= FASTEST_HEARD;

export class Clock {
  frame: number;
  playing = false;
  speed: Speed = 1;
  private readonly first: number;
  private rate: Rate = { num: 30, den: 1 };
  private length = 0;
  private started = 0;
  private startFrame = 0;
  private waiting = 0;
  private readonly listeners = new Set<() => void>();

  /** It never goes before `first`, and begins there again after the end. */
  constructor(frame = 0, first = 0) {
    this.first = first;
    this.frame = frame;
  }

  /** The film changed; stay where we are if that still exists. */
  setFilm(rate: Rate, length: number) {
    this.rate = rate;
    this.length = length;
    if (this.frame > Math.max(0, length - 1)) this.seek(Math.max(0, length - 1));
    else if (this.playing) this.anchor();
  }

  listen = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private tell() {
    this.listeners.forEach((l) => l());
  }

  private anchor() {
    this.started = performance.now();
    this.startFrame = this.frame;
  }

  seek(frame: number) {
    if (Number.isNaN(frame)) return;
    const next = Math.max(this.first, Math.min(this.length - 1, Math.round(frame)));
    if (next === this.frame && !this.playing) return;
    this.frame = next;
    this.anchor();
    this.tell();
  }

  play() {
    if (this.playing || this.length === 0) return;
    if (this.frame >= this.length - 1) this.frame = this.first;
    this.playing = true;
    this.anchor();
    this.tell();
    this.waiting = requestAnimationFrame(this.tick);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.waiting);
    this.tell();
  }

  setSpeed(speed: Speed) {
    if (speed === this.speed) return;
    this.speed = speed;
    this.anchor();
    this.tell();
  }

  /** One step faster or slower. */
  hurry(by: 1 | -1) {
    this.setSpeed(SPEEDS[SPEEDS.indexOf(this.speed) + by] ?? this.speed);
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  private tick = () => {
    if (!this.playing) return;
    const passed = performance.now() - this.started;
    const frame = this.startFrame + Math.floor((passed * this.speed * this.rate.num) / (1000 * this.rate.den));
    if (frame >= this.length) {
      this.frame = this.length - 1;
      this.pause();
      return;
    }
    if (frame !== this.frame) {
      this.frame = frame;
      this.tell();
    }
    this.waiting = requestAnimationFrame(this.tick);
  };
}

export function useFrame(clock: Clock): number {
  return useSyncExternalStore(clock.listen, () => clock.frame);
}

export function usePlaying(clock: Clock): boolean {
  return useSyncExternalStore(clock.listen, () => clock.playing);
}

export function useSpeed(clock: Clock): Speed {
  return useSyncExternalStore(clock.listen, () => clock.speed);
}

/** `1:07,3` */
export function clockText(frames: number, rate: Rate, tenths = false): string {
  const total = Math.floor((frames * rate.den * 10) / rate.num);
  const text = `${Math.floor(total / 600)}:${String(Math.floor(total / 10) % 60).padStart(2, '0')}`;
  return tenths ? `${text},${total % 10}` : text;
}

/** `4,2 s` */
export function secondsText(frames: number, rate: Rate): string {
  const tenths = Math.round((frames * rate.den * 10) / rate.num);
  return `${Math.floor(tenths / 10)},${tenths % 10} s`;
}
