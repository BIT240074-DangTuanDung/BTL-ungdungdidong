import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, View } from 'react-native';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { hub } from './RoomHub';
import { currentFinanceMonth, useFinanceReport, type FinanceSummary } from '@/hooks/useFinanceReport';
import { formatDate, formatPeriod, formatVnd, INVOICE_STATUS_LABEL } from '@/lib/format';
import type { InvoiceStatus } from '@/lib/types';
import { useRental } from '@/context/RentalContext';
import { formatFinanceMoney, OperatingExpenses, type Expense } from './OperatingExpenses';

type Entry = {
  id: string; period: string; dueDate: string; paidAt: string | null; status: InvoiceStatus;
  roomCode: string; propertyName: string; total: string;
  rent: string; electricity: string; water: string; other: string; otherNote: string;
  charges: { name: string; amount: string }[];
  payments: { id: string; amount: string; method: 'cash' | 'bank_transfer'; status: 'pending' | 'confirmed'; confirmedAt: string | null }[];
};
type ViewMode = 'billed' | 'received' | 'expenses';
const money = (value: string) => formatVnd(Number(value));

function changeMonth(month: string, offset: number) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7);
}

export default function RevenueTotals({ accountId }: { accountId: string | undefined }) {
  const { properties, rooms } = useRental();
  const [month, setMonth] = useState(currentFinanceMonth);
  const [yearly, setYearly] = useState(false);
  const [selectedProperty, setPropertyId] = useState('');
  const [selectedRoom, setRoomId] = useState('');
  const propertyId = properties.find(property => property.id === selectedProperty)?.id ?? properties[0]?.id ?? '';
  const roomId = rooms.find(room => room.id === selectedRoom && room.propertyId === propertyId)?.id ?? '';
  const financeAccount = propertyId ? accountId : undefined;
  const [view, setView] = useState<ViewMode>('billed');
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string>();
  const scope = [yearly ? 'year=' + month.slice(0, 4) : 'month=' + month,
    propertyId && 'propertyId=' + encodeURIComponent(propertyId), roomId && 'roomId=' + encodeURIComponent(roomId)].filter(Boolean).join('&');
  const summary = useFinanceReport<FinanceSummary>('/landlord/finance?' + scope, financeAccount);
  const expensesUnavailable = !!summary.data && summary.data.expenses === undefined;
  const expenseView = view === 'expenses' && !expensesUnavailable;
  const invoiceView = view === 'received' ? 'received' : 'billed';
  const detail = useFinanceReport<{ items: Entry[]; hasMore: boolean }>(
    '/landlord/finance/invoices?' + scope + '&view=' + invoiceView + '&page=' + page, expenseView ? undefined : financeAccount);
  const expenses = useFinanceReport<{ items: Expense[]; hasMore: boolean }>(
    '/landlord/finance/expenses?' + scope + '&page=' + page, expenseView ? financeAccount : undefined);
  const panel = expenseView ? expenses : detail;

  function resetPage() { setPage(1); setExpanded(undefined); }
  function pickMonth(offset: number) {
    setMonth(value => changeMonth(value, yearly ? offset * 12 : offset));
    resetPage();
  }
  function pickView(value: ViewMode) { setView(value); resetPage(); }
  function pickPage(offset: number) { setPage(value => value + offset); setExpanded(undefined); }
  function reload() { summary.reload(); panel.reload(); }

  return <FlatList data={expenseView ? [] : detail.data?.items ?? []} keyExtractor={item => item.id} contentContainerStyle={hub.page}
    refreshing={summary.loading || panel.loading} onRefresh={reload} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View style={{ gap: 12 }}>
      <Text style={hub.title}>Tổng quan tài chính</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <PrimaryButton title="Theo tháng" tone={yearly ? 'ghost' : 'primary'} onPress={() => { setYearly(false); resetPage(); }} />
        <PrimaryButton title="Theo năm" tone={yearly ? 'primary' : 'ghost'} onPress={() => { setYearly(true); resetPage(); }} />
      </View>
      <View style={hub.row}>
        <PrimaryButton title={yearly ? 'Năm trước' : 'Tháng trước'} tone="ghost" onPress={() => pickMonth(-1)} />
        <Text>{yearly ? month.slice(0, 4) : formatPeriod(month)}</Text>
        <PrimaryButton title={yearly ? 'Năm sau' : 'Tháng sau'} tone="ghost"
          disabled={yearly ? month.slice(0, 4) >= currentFinanceMonth().slice(0, 4) : month >= currentFinanceMonth()}
          onPress={() => pickMonth(1)} />
      </View>
      <ScrollView horizontal contentContainerStyle={{ gap: 8 }} showsHorizontalScrollIndicator={false}>
        {properties.map(property => <PrimaryButton key={property.id} title={property.name}
          tone={propertyId === property.id ? 'primary' : 'ghost'}
          onPress={() => { setPropertyId(property.id); setRoomId(''); resetPage(); }} />)}
      </ScrollView>
      {!propertyId && <Text style={hub.subtitle}>Chưa có khu trọ để xem thống kê.</Text>}
      {!!propertyId && <ScrollView horizontal contentContainerStyle={{ gap: 8 }} showsHorizontalScrollIndicator={false}>
        <PrimaryButton title="Tất cả phòng" tone={!roomId ? 'primary' : 'ghost'} onPress={() => { setRoomId(''); resetPage(); }} />
        {rooms.filter(room => room.propertyId === propertyId).map(room => <PrimaryButton key={room.id} title={'Phòng ' + room.code}
          tone={roomId === room.id ? 'primary' : 'ghost'} onPress={() => { setRoomId(room.id); resetPage(); }} />)}
      </ScrollView>}
      <Text style={hub.subtitle}>Hóa đơn tính theo kỳ. Thu và chi tính theo ngày giao dịch, giờ Việt Nam.</Text>
      {summary.loading ? <ActivityIndicator accessibilityLabel="Đang tải tổng quan tài chính" /> : null}
      {summary.data ? <Card>
        <Text>Hóa đơn đã phát hành · {formatFinanceMoney(summary.data.issued)}</Text>
        <Text style={hub.price}>Thực tế đã thu · {formatFinanceMoney(summary.data.received)}</Text>
        {summary.data.expenses !== undefined && summary.data.net !== undefined && <>
          <Text>Chi phí đã ghi nhận · {formatFinanceMoney(summary.data.expenses)}</Text>
          <Text>Chênh lệch thu chi · {formatFinanceMoney(summary.data.net)}</Text>
          {!!roomId && <Text style={hub.subtitle}>Chi phí chung của khu trọ được tính khi xem tất cả phòng.</Text>}
        </>}
        <Text>Chưa thanh toán · {money(summary.data.outstanding)}</Text>
        <Text>Trong đó quá hạn · {money(summary.data.overdue)}</Text>
        <Text>Chờ xác nhận thu · {money(summary.data.pending)}</Text>
      </Card> : null}
      {summary.error || panel.error ? <><Text accessibilityRole="alert">{summary.error || panel.error}</Text>
        <PrimaryButton title="Thử lại" tone="ghost" onPress={reload} /></> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <PrimaryButton title="Hóa đơn trong kỳ" tone={!expenseView && invoiceView === 'billed' ? 'primary' : 'ghost'} onPress={() => pickView('billed')} />
        <PrimaryButton title="Khoản đã thu" tone={view === 'received' ? 'primary' : 'ghost'} onPress={() => pickView('received')} />
        {!expensesUnavailable && <PrimaryButton title="Khoản chi" tone={expenseView ? 'primary' : 'ghost'} onPress={() => pickView('expenses')} />}
      </View>
      {expenseView && <OperatingExpenses key={accountId} accountId={accountId} entries={expenses.data?.items ?? []}
        loading={expenses.loading} failed={!!expenses.error} properties={properties} rooms={rooms}
        propertyId={propertyId} roomId={roomId} onChanged={() => { resetPage(); reload(); }} />}
    </View>}
    ListEmptyComponent={expenseView ? undefined : detail.loading ? <Text>Đang tải chi tiết…</Text> : detail.error ? undefined :
      <Text>{invoiceView === 'billed' ? 'Chưa có hóa đơn trong kỳ này.' : 'Chưa ghi nhận khoản thu trong khoảng đã chọn.'}</Text>}
    renderItem={({ item }) => <Card>
      <Text style={hub.section}>{item.propertyName} · Phòng {item.roomCode}</Text>
      <Text>{formatPeriod(item.period)} · {INVOICE_STATUS_LABEL[item.status]} · {money(item.total)}</Text>
      {view === 'received' ? <Text>Đã thu trong khoảng đã chọn · {item.payments.length ?
        formatVnd(item.payments.reduce((total, payment) => total + Number(payment.amount), 0)) : money(item.total)}</Text> : null}
      <PrimaryButton title={expanded === item.id ? 'Thu gọn' : 'Xem chi tiết khoản thu'} tone="ghost"
        onPress={() => setExpanded(previous => previous === item.id ? undefined : item.id)} />
      {expanded === item.id ? <InvoiceBreakdown item={item} /> : null}
    </Card>}
    ListFooterComponent={page > 1 || panel.data?.hasMore ? <View style={hub.row}>
      <PrimaryButton title="Trang trước" tone="ghost" disabled={page === 1 || panel.loading} onPress={() => pickPage(-1)} />
      <Text>Trang {page}</Text>
      <PrimaryButton title="Trang sau" tone="ghost" disabled={!panel.data?.hasMore || panel.loading} onPress={() => pickPage(1)} />
    </View> : undefined} />;
}

function InvoiceBreakdown({ item }: { item: Entry }) {
  return <>
    <Text>Hạn thanh toán · {formatDate(item.dueDate)}</Text>
    <Text>Tiền thuê phòng · {money(item.rent)}</Text>
    <Text>Tiền điện · {money(item.electricity)}</Text>
    <Text>Tiền nước · {money(item.water)}</Text>
    <Text>Khoản thu khác · {money(item.other)}{item.otherNote ? ` · ${item.otherNote}` : ''}</Text>
    {item.charges.length ? <Text style={hub.subtitle}>Chi tiết phí lưu trên hóa đơn</Text> : null}
    {item.charges.map(charge => <Text key={charge.name}>{charge.name} · {money(charge.amount)}</Text>)}
    {item.payments.map(payment => <Text key={payment.id}>
      {payment.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'} · {money(payment.amount)} · {payment.confirmedAt ?
        `Đã thu ngày ${formatDate(payment.confirmedAt)}` : 'Chờ xác nhận'}
    </Text>)}
    {!item.payments.length && item.status === 'paid' && item.paidAt ? <Text>Đã thu ngày {formatDate(item.paidAt)}</Text> : null}
    <PrimaryButton title="Mở hóa đơn" tone="ghost" onPress={() => router.navigate({ pathname: '/invoice/[id]', params: { id: item.id } })} />
  </>;
}
