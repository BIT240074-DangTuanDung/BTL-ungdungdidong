import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { Text, TextInput } from '@/components/Themed';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { useFinanceReport } from '@/hooks/useFinanceReport';
import { useSaveAction } from '@/hooks/useSaveAction';
import { list, request } from '@/lib/backend';
import { formatVnd } from '@/lib/format';
import type { RoomRentalContext } from '@/lib/room-rental';

type Resident = { id: string; tenant: { id: string; fullName: string } };

export default function ConfirmRoomRental() {
  const { id, inquiryId } = useLocalSearchParams<{ id: string; inquiryId?: string }>();
  const store = useRental();
  const scope = id && store.userRole === 'host' ? store.currentUser?.id : undefined;
  const context = useFinanceReport<RoomRentalContext>(`/rooms/${id}/invoice-context`, scope);
  const [residents, setResidents] = useState<Resident[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tenantId, selectTenant] = useState('');
  const [startDate, setStartDate] = useState('');
  const [monthlyRent, setMonthlyRent] = useState('');
  const [error, setError] = useState('');
  const { save, saving } = useSaveAction(setError);
  const [saved, setSaved] = useState<RoomRentalContext>();
  const inquiry = store.inquiries.find(row => row.id === inquiryId && row.roomId === id && row.status === 'accepted');
  const rental = saved?.rental ?? context.data?.rental;

  useEffect(() => {
    if (!scope) return;
    let active = true;
    void list<Resident>(`/v1/tenancies/rooms/${id}/residents`).then(rows => {
      if (active) setResidents(rows);
    }).catch(() => {
      if (active) setLoadError('Chưa tải được thành viên phòng.');
    });
    return () => { active = false; };
  }, [scope, id, attempt]);

  if (!scope) return <Text style={hub.page}>Chỉ chủ trọ được xác nhận hồ sơ thuê.</Text>;
  const choices = [...(residents ?? []).map(row => row.tenant)];
  if (inquiry?.user?.tenantId && !choices.some(row => row.id === inquiry.user?.tenantId)) {
    choices.push({ id: inquiry.user.tenantId, fullName: inquiry.name });
  }

  function submit() {
    void save(async () => {
      if (!tenantId || !choices.some(row => row.id === tenantId)) throw new Error('Chọn rõ người chịu trách nhiệm thanh toán.');
      const date = rental?.startDate.slice(0, 10) ?? startDate.trim();
      const rent = String(rental?.monthlyRent ?? monthlyRent.trim());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
        throw new Error('Nhập ngày bắt đầu thuê hợp lệ theo dạng YYYY-MM-DD.');
      }
      if (!/^\d{1,16}(\.\d{1,2})?$/.test(rent) || Number(rent) <= 0) throw new Error('Nhập giá thuê đã thống nhất lớn hơn 0.');
      const result = await request<RoomRentalContext>(`/rooms/${id}/rental`, 'POST', { tenantId, startDate: date, monthlyRent: rent,
        ...(inquiry?.user?.tenantId === tenantId ? { inquiryId: inquiry.id } : {}) });
      setSaved(result);
      void store.refresh().catch(() => undefined);
    });
  }

  const canSetPayer = !!context.data && (!rental || rental.payerDeparted);
  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
      <Text style={hub.title}>Hồ sơ thuê phòng {store.roomById(id)?.code ?? ''}</Text>
      {context.loading && <Text>Đang tải hồ sơ thuê…</Text>}
      {!!context.error && <Card><Text accessibilityRole="alert">{context.error}</Text><PrimaryButton title="Thử lại" onPress={context.reload} /></Card>}
      {rental && <Card>
        <Text>Người thanh toán · {rental.payerName}</Text>
        <Text>Ngày bắt đầu · {rental.startDate.slice(0, 10)}</Text>
        <Text>Tiền thuê · {formatVnd(Number(rental.monthlyRent))}</Text>
        {rental.payerDeparted && <Text>Người thanh toán đã chuyển đi.</Text>}
        {saved && <Text accessibilityRole="alert">Đã lưu hồ sơ thuê phòng.</Text>}
        {(saved ?? context.data)?.canInvoice && <PrimaryButton title="Lập hóa đơn" onPress={() => router.replace({ pathname: '/invoice/new', params: { roomId: id } })} />}
      </Card>}
      {canSetPayer && <Card>
        <FieldLabel>Chọn người chịu trách nhiệm thanh toán</FieldLabel>
        {choices.map(row => <PrimaryButton key={row.id} title={(row.id === tenantId ? 'Đã chọn · ' : '') + row.fullName} disabled={saving}
          tone={row.id === tenantId ? 'primary' : 'ghost'} onPress={() => selectTenant(row.id)} />)}
        {!residents && !loadError && <Text>Đang tải thành viên phòng…</Text>}
        {residents && !choices.length && <Text>Hãy thêm người đang lưu trú hoặc mở hồ sơ từ yêu cầu thuê đã được chấp nhận.</Text>}
        {!!loadError && <><Text accessibilityRole="alert">{loadError}</Text><PrimaryButton title="Tải lại thành viên" tone="ghost"
          onPress={() => { setLoadError(''); setAttempt(value => value + 1); }} /></>}
        {!rental && <>
          <FieldLabel>Ngày bắt đầu thuê (YYYY-MM-DD)</FieldLabel>
          <TextInput accessibilityLabel="Ngày bắt đầu thuê" value={startDate} onChangeText={setStartDate} placeholder="YYYY-MM-DD" />
          <FieldLabel>Giá thuê đã thống nhất (đồng/tháng)</FieldLabel>
          <TextInput accessibilityLabel="Giá thuê đã thống nhất" value={monthlyRent} onChangeText={setMonthlyRent} keyboardType="decimal-pad" />
        </>}
        {!!error && <Text accessibilityRole="alert">{error}</Text>}
        <PrimaryButton title={saving ? 'Đang lưu…' : 'Xác nhận hồ sơ thuê'} disabled={saving || !tenantId} onPress={submit} />
      </Card>}
    </ScrollView>
  </KeyboardAvoidingView>;
}
