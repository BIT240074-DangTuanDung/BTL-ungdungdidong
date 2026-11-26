import type { Contract } from './types';

export type RoomRentalContext = {
  rental: null | {
    id: string;
    tenantId: string;
    payerName: string;
    startDate: string;
    billingThrough?: string | null;
    monthlyRent: string;
    payerDeparted: boolean;
    promotion?: Contract['promotion'];
  };
  canInvoice: boolean;
  message: string;
};
