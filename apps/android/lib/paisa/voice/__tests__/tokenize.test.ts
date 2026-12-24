import { describe, expect, it } from "bun:test";
import { splitTranscript, tokenizeTranscript } from '../tokenize';

describe('splitTranscript', () => {
  it('lower-cases, drops punctuation and keeps separators inside numbers', () => {
    expect(splitTranscript('Petrol, ₹1,999!')).toEqual(['petrol', '1,999']);
    expect(splitTranscript('')).toEqual([]);
  });
});

describe('tokenizeTranscript', () => {
  it('collapses each number phrase into one number token and keeps the words it came from', () => {
    expect(tokenizeTranscript('do sau pachas rupees petrol')).toEqual([
      { kind: 'num', value: 250, text: 'do sau pachas' },
      { kind: 'word', value: 'rupees' },
      { kind: 'word', value: 'petrol' },
    ]);
  });

  it('reads k as a thousand multiplier', () => {
    expect(tokenizeTranscript('spent 2.5k today')).toEqual([
      { kind: 'word', value: 'spent' },
      { kind: 'num', value: 2500, text: '2.5 k' },
      { kind: 'word', value: 'today' },
    ]);
  });

  it('does not turn the verb "do" into a number', () => {
    expect(tokenizeTranscript('do it')).toEqual([
      { kind: 'word', value: 'do' },
      { kind: 'word', value: 'it' },
    ]);
  });
});
