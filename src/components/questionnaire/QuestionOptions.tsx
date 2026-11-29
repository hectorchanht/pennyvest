'use client';

// The questionnaire's option list — ONE component for both the quiz
// (QuestionCard) and review-editing (ReviewCard), which used to duplicate
// the option-button rendering and the multi-select toggle logic.
// Astryx RadioList (single-select) / CheckboxList (multi-select) inside
// an AstryxScope (fleet optimization wave, step 3).
//
// The "none of the above" rule lives here: the score-0 option is
// exclusive — selecting it clears everything else, and selecting
// anything else clears it. The lists report raw value arrays; this
// adapter restores the toggle semantics the hand-rolled buttons had.

import { CheckboxList, CheckboxListItem, RadioList, RadioListItem } from '@astryxdesign/core';
import AstryxScope from '@/components/astryx/AstryxScope';

interface QuestionOptionsProps {
  /** Accessible group label (the question text). */
  groupLabel: string;
  multiSelect: boolean;
  /** Translated option labels, in option order. */
  labels: string[];
  /** Index of the score-0 "none of the above" option, or -1. */
  noneIndex: number;
  selected: number | number[] | undefined;
  onSelect: (indices: number | number[]) => void;
}

export default function QuestionOptions({
  groupLabel,
  multiSelect,
  labels,
  noneIndex,
  selected,
  onSelect,
}: QuestionOptionsProps) {
  if (multiSelect) {
    const prev = Array.isArray(selected) ? selected : [];
    return (
      <AstryxScope>
        <CheckboxList
          label={groupLabel}
          isLabelHidden
          value={prev.map(String)}
          onChange={(values) => {
            const next = values.map(Number);
            if (noneIndex >= 0) {
              // Newly selecting "none" collapses the selection to it.
              if (next.includes(noneIndex) && !prev.includes(noneIndex)) {
                onSelect([noneIndex]);
                return;
              }
              // Selecting anything else while "none" is held drops "none".
              if (next.includes(noneIndex) && next.length > 1) {
                onSelect(next.filter((i) => i !== noneIndex));
                return;
              }
            }
            onSelect(next);
          }}
        >
          {labels.map((label, i) => (
            <CheckboxListItem key={i} value={String(i)} label={label} />
          ))}
        </CheckboxList>
      </AstryxScope>
    );
  }

  return (
    <AstryxScope>
      <RadioList
        label={groupLabel}
        isLabelHidden
        value={typeof selected === 'number' ? String(selected) : ''}
        onChange={(v) => onSelect(Number(v))}
      >
        {labels.map((label, i) => (
          <RadioListItem key={i} value={String(i)} label={label} />
        ))}
      </RadioList>
    </AstryxScope>
  );
}
