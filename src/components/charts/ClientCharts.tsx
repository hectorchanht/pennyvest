'use client';

import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';

const AllocationDonutDynamic = dynamic(
  () => import('@/components/landing/AllocationDonut'),
  { ssr: false, loading: () => <Skeleton className="h-[220px] w-[220px] rounded-full mx-auto" /> }
);

interface DonutSegment {
  slug: string;
  name: string;
  weight: number;
  color: string;
}

interface AllocationDonutClientProps {
  segments: DonutSegment[];
  activeSlug?: string | null;
  onHover?: (slug: string | null) => void;
  fundsLabel?: string;
}

export function AllocationDonutClient(props: AllocationDonutClientProps) {
  return <AllocationDonutDynamic {...props} />;
}
