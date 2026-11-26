import type { Invoice } from '@prisma/client';

export function invoiceTotal(invoice: Pick<Invoice,
  'rent' | 'electricityNew' | 'electricityOld' | 'electricityRate' |
  'waterNew' | 'waterOld' | 'waterRate' | 'other'>) {
  return invoice.rent
    .add(invoice.electricityNew.sub(invoice.electricityOld).mul(invoice.electricityRate))
    .add(invoice.waterNew.sub(invoice.waterOld).mul(invoice.waterRate))
    .add(invoice.other)
    .toFixed(2);
}
