import { Text } from '@/components/Themed';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { calcInvoiceTotal, formatDate, formatPeriod, formatVnd, INVOICE_STATUS_LABEL } from '@/lib/format';
import type { AppData, Contract, Invoice, Tenant } from '@/lib/types';

type SummaryData = Pick<AppData, 'rooms' | 'properties' | 'contracts' | 'invoices'>;

function byTenant<T extends { tenantId: string }>(items: T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(item.tenantId);
    if (group) group.push(item);
    else groups.set(item.tenantId, [item]);
  }
  return groups;
}

export function tenantOverviews(data: SummaryData) {
  const rooms = new Map(data.rooms.map(room => [room.id, room]));
  const properties = new Map(data.properties.map(property => [property.id, property.name]));
  const contracts = byTenant(data.contracts);
  const invoices = byTenant(data.invoices);

  return (tenant: Tenant) => {
    const currentContracts = contracts.get(tenant.id) ?? [];
    const stay = tenant.stay;
    const matching = stay ? currentContracts.filter(row => row.roomId === stay.roomId) : currentContracts;
    const active = matching.find(row => row.active);
    const contract: Contract | undefined = active ?? matching.reduce<Contract | undefined>((latest, item) =>
      !latest || item.startDate > latest.startDate ? item : latest, undefined);
    const roomId = stay?.roomId ?? contract?.roomId;
    const room = roomId ? rooms.get(roomId) : undefined;
    const currentInvoices = (invoices.get(tenant.id) ?? []).filter(row => !roomId || row.roomId === roomId);
    const invoice = currentInvoices.reduce<Invoice | undefined>((latest, item) =>
      !latest || item.period > latest.period ? item : latest, undefined);
    const openInvoices = currentInvoices.filter(row => row.status === 'unpaid' || row.status === 'overdue')
      .sort((left, right) => right.period.localeCompare(left.period));
    const billedOutstanding = openInvoices.reduce((amount, row) => amount + (row.total === undefined
      ? calcInvoiceTotal(row, rooms.get(row.roomId)?.electricityRate ?? 0, rooms.get(row.roomId)?.waterRate ?? 0)
      : Number(row.total)), 0);
    const state = stay ? (stay.endedAt ? 'ended' : 'staying') : active ? 'staying' : contract ? 'ended' : 'unassigned';
    return { state, roomId, roomCode: stay?.roomCode ?? room?.code,
      propertyName: stay?.propertyName ?? (room && properties.get(room.propertyId)),
      startedAt: stay?.startedAt ?? contract?.startDate, roommates: stay?.roommates ?? [], contract, invoice, openInvoices, billedOutstanding } as const;
  };
}

export function TenantStaySummary({ overview }: { overview: ReturnType<ReturnType<typeof tenantOverviews>> }) {
  const rentalMode = useBackendFeatures()?.roomRentalBilling !== false;
  const { state, roomCode, propertyName, startedAt, roommates, contract, invoice, openInvoices, billedOutstanding } = overview;
  const label = { staying: 'Đang lưu trú', ended: 'Đã rời phòng', unassigned: 'Chưa gắn phòng' }[state];
  return <>
    <Text>{[label, propertyName, roomCode ? `Phòng ${roomCode}` : null].filter(Boolean).join(' · ')}</Text>
    {startedAt ? <Text>Bắt đầu thuê {formatDate(startedAt)}</Text> : null}
    {!rentalMode && <Text>{contract?.active ? 'Hợp đồng đang hiệu lực' : contract ? 'Hợp đồng đã kết thúc' : 'Chưa có hợp đồng riêng'}</Text>}
    <Text>{invoice ? `${formatPeriod(invoice.period)} · ${INVOICE_STATUS_LABEL[invoice.status] ?? 'Chưa rõ tình trạng thanh toán'}` : 'Chưa có hóa đơn'}</Text>
    {openInvoices.length > 0 && <Text>{openInvoices.length} hóa đơn chưa thanh toán · Tổng tiền đã lập {formatVnd(billedOutstanding)}</Text>}
    {roommates.length ? <Text>Ở cùng {roommates.join(', ')}</Text> : null}
  </>;
}
