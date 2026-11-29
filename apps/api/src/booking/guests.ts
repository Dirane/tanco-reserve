import type { Guest } from '@prisma/client';
import { intakeFieldsSchema, validateCustomFields, type IntakeField } from '@tanco/shared';
import type { Tx } from '../db/prisma.service';
import { Errors } from '../common/errors';

/** Same email = same guest; otherwise match by phone; otherwise create. */
export async function upsertGuest(
  tx: Tx,
  restaurantId: string,
  g: { name: string; email?: string | null; phone?: string | null; marketingConsent?: boolean; smsConsent?: boolean },
): Promise<Guest> {
  const consents = {
    ...(g.marketingConsent !== undefined ? { marketingConsent: g.marketingConsent } : {}),
    ...(g.smsConsent !== undefined ? { smsConsent: g.smsConsent } : {}),
  };
  if (g.email) {
    return tx.guest.upsert({
      where: { restaurantId_email: { restaurantId, email: g.email } },
      create: { restaurantId, name: g.name, email: g.email, phone: g.phone ?? null, ...consents },
      update: { name: g.name, ...(g.phone ? { phone: g.phone } : {}), ...consents },
    });
  }
  if (g.phone) {
    const existing = await tx.guest.findFirst({ where: { restaurantId, phone: g.phone }, orderBy: { createdAt: 'asc' } });
    if (existing) return tx.guest.update({ where: { id: existing.id }, data: { name: g.name, ...consents } });
  }
  return tx.guest.create({ data: { restaurantId, name: g.name, phone: g.phone ?? null, ...consents } });
}

/** A service's stored intake fields (validated when saved; anything unreadable counts as none). */
export function intakeFieldsOf(raw: unknown): IntakeField[] {
  const r = intakeFieldsSchema.safeParse(raw ?? []);
  return r.success ? r.data : [];
}

/**
 * Validate custom field answers against the intake fields (400 VALIDATION_ERROR with issues).
 * Staff entering a booking may leave required answers empty (they can be collected on arrival).
 */
export function checkCustomFields(rawFields: unknown, values: Record<string, unknown> | undefined, staff = false) {
  const fields = intakeFieldsOf(rawFields).map((f) => (staff ? { ...f, required: false } : f));
  const { issues, values: clean } = validateCustomFields(fields, values);
  if (issues.length) throw Errors.validation(issues);
  return clean;
}
