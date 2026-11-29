'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui';
import { SetupWizard } from '../SetupWizard';
import { useIndustry } from './hooks';
import { IndustrySetup } from './IndustrySetup';

/** /dashboard/setup: restaurants keep the table wizard; every other industry gets the template wizard. */
export function SetupSwitch() {
  const { ready, isRestaurant } = useIndustry();
  const qc = useQueryClient();
  if (!ready) return <Skeleton className="h-96" />;
  if (isRestaurant) return <SetupWizard />;
  return <IndustrySetup onRestaurant={() => qc.invalidateQueries({ queryKey: ['admin'] })} />;
}
