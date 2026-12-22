import { describe, expect, it } from 'vitest';
import { parseQuickImport, toQuickImportText } from './quickImport';
import { parseCsv, toCsv } from './csv';
import { parseFoundyJson } from './foundyJson';
import { cardsToWrite, duplicateKey } from './validate';

const nasty = [
  {
    question: 'Which lines?\nQuestion: not a marker\nQ: nor this',
    answer: '**bold** first\n\nANSWER: still text\n\\Hint: already escaped\n- Tags: x',
    hint: '_italic_ hint',
    explanation: 'one\nExplanation：full width',
    tags: ['a', 'b'],
    aliases: ['x|y', 'z;w', 'plain'],
  },
  { question: '__init__ does what?', answer: '```\nif a:\n\n\n    b\n```', hint: '', explanation: '', tags: [], aliases: [] },
];
const pick = (c: (typeof nasty)[number]) => ({ question: c.question, answer: c.answer, hint: c.hint, explanation: c.explanation, tags: c.tags, aliases: c.aliases });

describe('export → import round trip', () => {
  it('TXT keeps marker-like lines, emphasis, aliases and code blank lines', () => {
    const r = parseQuickImport(toQuickImportText(nasty));
    expect(r.cards.map(pick)).toEqual(nasty);
    expect(r.issues).toHaveLength(0);
  });

  it('CSV keeps all text fields', () => {
    expect(parseCsv(toCsv(nasty)).cards.map(pick)).toEqual(nasty);
  });

  it('JSON keeps images, including image-only cards, and ignores non-data URLs', () => {
    const img = 'data:image/png;base64,AA==';
    const r = parseFoundyJson(
      JSON.stringify({
        format: 'foundy-deck',
        deck: { name: 'd' },
        cards: [
          { question: '', answer: 'a', questionImage: img },
          { question: 'What is this?', answer: 'cat', questionImage: img },
          { question: 'What is this?', answer: 'cat', questionImage: 'data:image/png;base64,BB==' },
          { question: 'q', answer: 'a', questionImage: 'https://example.test/x.png', srs: { reps: 3 } },
        ],
      }),
    );
    expect(r.stats).toMatchObject({ valid: 4, invalid: 0, duplicates: 0 });
    expect(r.cards[0].questionImage).toBe(img);
    expect(r.cards[3].questionImage).toBeNull();
    expect(r.issues.map((i) => i.severity)).toEqual(['info']);
  });
});

describe('pasted QUESTION/ANSWER edge cases', () => {
  it('handles full-width colon, any case and blank lines inside an answer', () => {
    const r = parseQuickImport('ｑ\n\nqUeStIoN： hello\nAnSwEr： line one\n\n\nline two');
    expect(r.cards[0]).toMatchObject({ question: 'hello', answer: 'line one\n\nline two', status: 'valid' });
  });

  it('reports a missing ANSWER with its line number', () => {
    const r = parseQuickImport('QUESTION: a\nANSWER: b\n\nQUESTION: lonely');
    expect(r.cards[1]).toMatchObject({ status: 'invalid', location: 'Line 4', startLine: 4 });
    expect(r.cards[1].errors[0].code).toBe('missing-answer');
  });

  it('strips emphasis that wraps a marker only', () => {
    const r = parseQuickImport('**Question:** a\n**Answer: b**\n\nQUESTION: **c**\nANSWER: *d*');
    expect(r.cards.map((c) => [c.question, c.answer])).toEqual([
      ['a', 'b'],
      ['**c**', '*d*'],
    ]);
  });
});

describe('cardsToWrite', () => {
  it('drops cards that appeared in the deck after the preview but keeps ticked duplicates', () => {
    const [a, b, c] = parseQuickImport('QUESTION: a\nANSWER: 1\n\nQUESTION: b\nANSWER: 2\n\nQUESTION: c\nANSWER: 3', {
      existingKeys: new Set([duplicateKey('c', '3')]),
    }).cards;
    const now = new Set([duplicateKey('b', '2'), duplicateKey('c', '3')]);
    expect(cardsToWrite([a, b, c], now).map((x) => x.question)).toEqual(['a', 'c']);
  });
});
