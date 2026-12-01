import { ChangeSet, StateEffect, StateField, Text, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { TextRange } from '@/lib/added-text';

export const setAddedRanges = StateEffect.define<TextRange[]>();

const addedMark = Decoration.mark({
  class: 'added-edit',
  attributes: { 'data-added': 'true' },
});

export function clipRanges(ranges: TextRange[], length: number): TextRange[] {
  return ranges
    .map((range) => ({
      from: Math.max(0, Math.min(range.from, length)),
      to: Math.max(0, Math.min(range.to, length)),
    }))
    .filter((range) => range.from < range.to)
    .sort((left, right) => left.from - right.from || left.to - right.to);
}

export function mapRangesThroughChange(ranges: TextRange[], changes: ChangeSet, length: number): TextRange[] {
  return clipRanges(
    ranges.map((range) => ({
      from: changes.mapPos(range.from, 1),
      to: changes.mapPos(range.to, -1),
    })),
    length,
  );
}

export function shiftRanges(
  doc: string,
  ranges: TextRange[],
  edit: { from: number; to: number; insert: string },
): { doc: string; ranges: TextRange[] } {
  const text = Text.of(doc.split('\n'));
  const changes = ChangeSet.of([edit], text.length);
  const next = changes.apply(text);
  return {
    doc: next.toString(),
    ranges: mapRangesThroughChange(ranges, changes, next.length),
  };
}

const addedRangesField = StateField.define<TextRange[]>({
  create: () => [],
  update(ranges, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setAddedRanges)) return clipRanges(effect.value, transaction.state.doc.length);
    }
    if (!transaction.docChanged) return ranges;
    return mapRangesThroughChange(ranges, transaction.changes, transaction.state.doc.length);
  },
});

function paint(ranges: TextRange[]): DecorationSet {
  if (ranges.length === 0) return Decoration.none;
  return Decoration.set(ranges.map((range) => addedMark.range(range.from, range.to)), true);
}

export function addedHighlightExtension(): Extension {
  return [
    addedRangesField,
    EditorView.decorations.compute([addedRangesField], (state) => paint(state.field(addedRangesField))),
  ];
}
