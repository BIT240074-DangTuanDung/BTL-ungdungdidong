import { z } from 'zod';

const text = z.string().trim().max(2000);
const clause = text.default('');
export const editableClauses = z.strictObject({
  useRules: text,
  assetCare: text,
  repairs: text,
  handover: text,
});

export const contractTermsBody = editableClauses.extend({
  useRules: clause,
  assetCare: clause,
  repairs: clause,
  handover: clause,
  landlordAddress: z.string().trim().min(3).max(300),
  tenantAddress: z.string().trim().min(3).max(300),
  payment: clause,
  utilities: clause,
  renewal: clause,
  termination: clause,
  deposit: clause,
  dispute: clause,
  documentRef: z.string().trim().min(3).max(200),
});
