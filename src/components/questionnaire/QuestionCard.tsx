'use client';

import { useTranslations } from 'next-intl';
import type { Question } from '@/lib/questionnaire/types';
import QuestionOptions from './QuestionOptions';

interface QuestionCardProps {
  question: Question;
  translatedText: string;
  translatedHint?: string;
  translatedOptions: string[];
  sectionName: string;
  questionIndex: number;
  totalQuestions: number;
  selectedIndices: number | number[] | undefined;
  onSelect: (indices: number | number[]) => void;
}

export default function QuestionCard({
  question,
  translatedText,
  translatedHint,
  translatedOptions,
  sectionName,
  questionIndex,
  totalQuestions,
  selectedIndices,
  onSelect,
}: QuestionCardProps) {
  const t = useTranslations('questionnaire');

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-brand-green">
          {sectionName}
        </p>
        <p className="text-sm text-text-muted">
          {t('questionOf', { current: questionIndex + 1, total: totalQuestions })}
        </p>
      </div>

      <h2 className="text-xl font-semibold text-text-primary leading-relaxed">
        {translatedText}
      </h2>

      {translatedHint && (
        <p className="text-sm text-text-muted">{translatedHint}</p>
      )}

      <QuestionOptions
        groupLabel={translatedText}
        multiSelect={!!question.multiSelect}
        labels={translatedOptions}
        noneIndex={question.options.findIndex((o) => o.score === 0)}
        selected={selectedIndices}
        onSelect={onSelect}
      />
    </div>
  );
}
