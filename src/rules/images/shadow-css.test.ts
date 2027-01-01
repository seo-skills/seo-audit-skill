/** A `<style>` in a shadow root is about what is inside that root, and no other is */
import { describe, expect, it } from 'vitest';
import { judge, page } from './test-page.js';

const IMG = '<img src="/a.jpg" alt="A boat">';
const CSS = '<style>img{width:4rem;height:4rem}</style>';
const root = (inside: string): string => `<my-card><template shadowrootmode="open">${inside}</template></my-card>`;
const status = async (body: string, head = '') => (await judge('images-dimensions', page(body, {}, head))).status;

describe('images-dimensions: CSS of a shadow root', () => {
  it('FIXED holds no place outside it', async () => {
    expect(await status(root(CSS) + IMG)).toBe('warn');
    expect(await status(root('<style>.x{img{width:4rem;height:4rem}}</style>') + `<div class="x">${IMG}</div>`)).toBe('warn');
  });
  it('holds the place inside it', async () => {
    expect(await status(root(CSS + IMG))).toBe('pass');
  });
  it("FIXED is not reached by the page's CSS or another root's", async () => {
    expect(await status(root(IMG), CSS)).toBe('warn');
    expect(await status(root(CSS) + root(IMG))).toBe('warn');
  });
  it('FIXED counts for nothing in a template that is not drawn', async () => {
    expect(await status(`<template>${CSS}</template>${IMG}`)).toBe('warn');
  });
  it("reads the page's own as before", async () => {
    expect(await status(IMG, CSS)).toBe('pass');
  });
});
