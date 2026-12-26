import { describe, expect, it } from 'vitest';
import { Frontier } from './frontier.js';

const hostOf = (url: string) => new URL(url).host;

describe('the URLs waiting to be crawled', () => {
  it('gives the first in order of arrival whose host has room', () => {
    const queue = new Frontier(hostOf);
    for (const url of ['http://a/1', 'http://b/1', 'http://a/2']) queue.push(url);
    expect(queue.takeFirst((host) => host === 'b')).toBe('http://b/1');
    queue.push('http://b/2');
    expect(queue.takeFirst(() => true)).toBe('http://a/1');
    queue.unshift('http://b/0');
    expect([queue.takeFirst(() => true), queue.takeFirst(() => true), queue.takeFirst(() => true), queue.takeFirst(() => true)]).toEqual(['http://b/0', 'http://a/2', 'http://b/2', undefined]);
  });

  it('asks about a host that is full once, not about each of its URLs', () => {
    const queue = new Frontier(hostOf);
    for (let i = 0; i < 1000; i++) queue.push(`http://a/${i}`);
    let asked = 0;
    expect(queue.takeFirst(() => (asked++, false))).toBeUndefined();
    expect(asked).toBe(1);
    expect(queue.length).toBe(1000);
  });
});
