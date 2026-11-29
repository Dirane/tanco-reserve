'use client';
import type { PublicService, UniversalCatalog } from '@/lib/types-public';
import { SessionPicker } from './SessionPicker';
import { ServiceSlotPicker, type WaitlistContext } from './ServiceSlotPicker';
import { StayPicker } from './StayPicker';
import type { Selection } from './lib/selection';

export interface PickerInitial {
  date?: string;
  quantity?: number;
  durationMinutes?: number;
  checkIn?: string | null;
  checkOut?: string | null;
}

/** Dispatches to the picker for the service's booking model. */
export function ServicePicker(props: {
  catalog: UniversalCatalog;
  service: PublicService;
  selectedKey: string | null;
  onSelection: (s: Selection | null) => void;
  onWaitlist?: (ctx: WaitlistContext) => void;
  mode?: 'book' | 'reschedule';
  initial?: PickerInitial;
  headingLevel?: 2 | 3;
}) {
  switch (props.service.model) {
    case 'CAPACITY_SESSION':
      return <SessionPicker {...props} />;
    case 'NIGHTLY_STAY':
      return <StayPicker {...props} />;
    default:
      return <ServiceSlotPicker {...props} />;
  }
}
