import { describe, expect, it } from 'vitest';
import { isMine, newAttachment, readAttachment, readSocketId } from './socketId';

describe('newAttachment', () => {
  it('carries the generated id and no hold', () => {
    expect(newAttachment(() => 'abc')).toEqual({ id: 'abc', hold: null });
  });
});

describe('readAttachment', () => {
  it('reads back what newAttachment made, with a hold', () => {
    const att = { ...newAttachment(() => 'abc'), hold: { faultId: 'f1', startedAt: 5 } };
    expect(readAttachment(att)).toEqual(att);
  });

  it('gives a socket without an attachment no id and no hold', () => {
    expect(readAttachment(null)).toEqual({ id: null, hold: null });
    expect(readAttachment({ id: 'abc' })).toEqual({ id: 'abc', hold: null });
  });

  it('ignores a leftover protocol field', () => {
    expect(readAttachment({ id: 'a', protocol: 2, hold: null })).toEqual({ id: 'a', hold: null });
  });

  it('drops a malformed hold', () => {
    expect(readAttachment({ id: 'a', hold: { faultId: '', startedAt: 1 } }).hold).toBeNull();
    expect(readAttachment({ id: 'a', hold: { faultId: 'f', startedAt: 'x' } }).hold).toBeNull();
    expect(readAttachment({ id: 'a', hold: 'f' }).hold).toBeNull();
  });
});

describe('readSocketId', () => {
  it('reads the id back from an attachment', () => {
    expect(readSocketId({ id: 'abc' })).toBe('abc');
  });

  it('returns null for sockets without a usable id', () => {
    expect(readSocketId(null)).toBeNull();
    expect(readSocketId(undefined)).toBeNull();
    expect(readSocketId('abc')).toBeNull();
    expect(readSocketId({})).toBeNull();
    expect(readSocketId({ id: '' })).toBeNull();
    expect(readSocketId({ id: 42 })).toBeNull();
    expect(readSocketId([{ id: 'abc' }])).toBeNull();
  });
});

describe('isMine', () => {
  it('is true only for the same id', () => {
    expect(isMine('a', 'a')).toBe(true);
    expect(isMine('a', 'b')).toBe(false);
  });

  it('never matches a missing id, not even another missing id', () => {
    expect(isMine(null, null)).toBe(false);
    expect(isMine(null, 'a')).toBe(false);
    expect(isMine('a', null)).toBe(false);
  });
});
