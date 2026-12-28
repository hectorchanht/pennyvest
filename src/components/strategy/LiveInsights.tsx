'use client';

import AiModelPicker from '@/components/ai/AiModelPicker';
import { useAiAnswer } from '@/lib/ai/use-ai-answer';
import { Skeleton } from '@/components/ui/skeleton';
import OpportunityCard from './OpportunityCard';
import PortfolioNotes from './PortfolioNotes';
import type { OpportunityData, PortfolioNotesData } from '@/lib/data/insights';

interface LiveInsightsProps {
  slug: string;
  locale: string;
  labels: {
    opportunitiesTitle: string;
    opportunitiesSubtitle: string;
    notesTitle: string;
    notesSubtitle: string;
    confidence: string;
    horizon: string;
    logic: string;
    catalysts: string;
    risks: string;
    riskManagement: string;
    cashStrategy: string;
    actionHold: string;
    actionAdd: string;
    actionReduce: string;
    loading: string;
    error: string;
  };
}

interface InsightsResponse {
  data: {
    opportunities: OpportunityData[];
    portfolioNotes: PortfolioNotesData;
  };
  cachedAt: number;
}

export default function LiveInsights({ slug, locale, labels }: LiveInsightsProps) {
  const { status, data: answer, code, detail, retry } = useAiAnswer<InsightsResponse>(`/api/insights/${slug}?locale=${locale}`);
  const data = answer?.data;

  const oppLabels = {
    confidence: labels.confidence,
    horizon: labels.horizon,
    logic: labels.logic,
    catalysts: labels.catalysts,
    risks: labels.risks,
    actionHold: labels.actionHold,
    actionAdd: labels.actionAdd,
    actionReduce: labels.actionReduce,
  };

  const notesLabels = {
    title: labels.notesTitle,
    subtitle: labels.notesSubtitle,
    riskManagement: labels.riskManagement,
    cashStrategy: labels.cashStrategy,
    actionHold: labels.actionHold,
    actionAdd: labels.actionAdd,
    actionReduce: labels.actionReduce,
  };

  // The picker stays mounted through loading and errors: it holds focus and the
  // half-typed form, says what went wrong and offers the retry.
  return (
    <>
      <AiModelPicker status={status} code={code} detail={detail} onRetry={retry} />
      {status === 'loading' && (
        <div className="space-y-8">
          <section className="mb-8">
            <Skeleton className="h-6 w-48 mb-4" />
            <div className="grid gap-4 sm:grid-cols-1 md:grid-cols-2">
              <Skeleton className="h-48 w-full rounded-lg" />
              <Skeleton className="h-48 w-full rounded-lg" />
            </div>
          </section>
          <section className="mb-8">
            <Skeleton className="h-6 w-48 mb-4" />
            <Skeleton className="h-32 w-full rounded-lg" />
          </section>
        </div>
      )}

      {/* Opportunities */}
      {data && data.opportunities.length > 0 && (
        <section className="mb-8">
          <div className="mb-4">
            <h2 className="text-xl font-bold text-text-primary">
              {labels.opportunitiesTitle}
            </h2>
            <p className="text-sm text-text-secondary mt-1">
              {labels.opportunitiesSubtitle}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-1 md:grid-cols-2">
            {data.opportunities.map((opp, i) => (
              <OpportunityCard key={i} data={opp} labels={oppLabels} />
            ))}
          </div>
        </section>
      )}

      {/* Portfolio Notes */}
      {data?.portfolioNotes && (
        <PortfolioNotes
          actionSummary={data.portfolioNotes.actionSummary}
          description={data.portfolioNotes.description}
          holdingAdjustments={data.portfolioNotes.holdingAdjustments}
          riskNote={data.portfolioNotes.riskNote}
          cashNote={data.portfolioNotes.cashNote}
          labels={notesLabels}
        />
      )}
    </>
  );
}
