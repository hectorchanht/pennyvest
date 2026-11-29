'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@astryxdesign/core';
import { sections } from '@/lib/questionnaire/questions';
import type { QuestionnaireResult } from '@/lib/questionnaire/types';
import AstryxScope from '@/components/astryx/AstryxScope';
import QuestionOptions from './QuestionOptions';
import ResultsCard from './ResultsCard';

interface ReviewCardProps {
  answers: Record<string, number | number[]>;
  result: QuestionnaireResult;
  onAnswerChange: (questionId: string, value: number | number[]) => void;
  onRetake: () => void;
}

export default function ReviewCard({
  answers,
  result,
  onAnswerChange,
  onRetake,
}: ReviewCardProps) {
  const t = useTranslations('questionnaire');
  const [editingId, setEditingId] = useState<string | null>(null);

  function getSelectedLabel(questionId: string): string {
    const answer = answers[questionId];
    // Find the question
    for (const section of sections) {
      const q = section.questions.find((q) => q.id === questionId);
      if (!q) continue;
      if (Array.isArray(answer)) {
        if (answer.length === 0) return t(`q.${questionId}.o.${q.options.length - 1}` as 'q.c1.o.0');
        return answer.map((idx) => t(`q.${questionId}.o.${idx}` as 'q.c1.o.0')).join(', ');
      }
      if (typeof answer === 'number') {
        return t(`q.${questionId}.o.${answer}` as 'q.c1.o.0');
      }
    }
    return '—';
  }

  function handleOptionsChange(
    questionId: string,
    question: (typeof sections)[0]['questions'][0],
    indices: number | number[]
  ) {
    onAnswerChange(questionId, indices);
    // Single-select commits and closes; multi-select stays open for the
    // explicit Done button (same behaviour as the old option buttons).
    if (!question.multiSelect) setEditingId(null);
  }

  return (
    <div className="space-y-8">
      <ResultsCard result={result} hideActions />

      <div className="space-y-6">
        {sections.map((section) => (
          <div key={section.id} className="space-y-3">
            <h3 className="text-xs font-medium uppercase tracking-wider text-brand-green">
              {t(`sections.${section.id}` as 'sections.capacity')}
            </h3>

            {section.questions.map((q, qIdx) => {
              const isEditing = editingId === q.id;
              const answer = answers[q.id];

              return (
                <div
                  key={q.id}
                  className="rounded-lg border border-border bg-surface p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-text-primary font-medium">
                        {t(`q.${q.id}.text` as 'q.c1.text')}
                      </p>
                      {!isEditing && (
                        <p className="text-sm text-brand-green mt-1 truncate">
                          {getSelectedLabel(q.id)}
                        </p>
                      )}
                    </div>
                    <AstryxScope className="shrink-0">
                      <Button
                        variant="ghost"
                        size="sm"
                        label={isEditing ? t('done') : t('edit')}
                        onClick={() => setEditingId(isEditing ? null : q.id)}
                      />
                    </AstryxScope>
                  </div>

                  {isEditing && (
                    <div className="space-y-2 pt-1">
                      <QuestionOptions
                        groupLabel={t(`q.${q.id}.text` as 'q.c1.text')}
                        multiSelect={!!q.multiSelect}
                        labels={q.options.map((_, i) => t(`q.${q.id}.o.${i}` as 'q.c1.o.0'))}
                        noneIndex={q.options.findIndex((o) => o.score === 0)}
                        selected={answer}
                        onSelect={(indices) => handleOptionsChange(q.id, q, indices)}
                      />
                      {q.multiSelect && (
                        <AstryxScope>
                          <Button
                            variant="primary"
                            size="sm"
                            label={t('done')}
                            onClick={() => setEditingId(null)}
                          />
                        </AstryxScope>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="pt-4">
        <AstryxScope>
          <Button variant="secondary" size="lg" width="100%" label={t('retake')} onClick={onRetake} />
        </AstryxScope>
      </div>
    </div>
  );
}
