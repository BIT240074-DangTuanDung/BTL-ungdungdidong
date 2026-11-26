import { useSaveAction } from '@/hooks/useSaveAction';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  } from 'react-native';

import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { calcInvoiceTotal, currentPeriod, formatDate, formatVnd } from '@/lib/format';
import { backOrReplace } from '@/lib/navigation';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { includesPromotionPeriod } from '@/lib/campaigns';
import { backendUrl } from '@/lib/backend';
import { useFinanceReport } from '@/hooks/useFinanceReport';
import type { Contract, ContractActivation } from '@/lib/types';
import type { RoomRentalContext } from '@/lib/room-rental';

function defaultDueDate() {
  const [year, month] = currentPeriod().split('-').map(Number);
  return new Date(Date.UTC(year, month, 5)).toISOString().slice(0, 10);
}

export default function NewInvoiceScreen() {
  const { roomId: preselect } = useLocalSearchParams<{ roomId?: string }>();
  const store = useRental();
  const features = useBackendFeatures();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const { saving, save } = useSaveAction(setError);
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const tint = useThemeColor({}, 'tint');
  const occupiedRooms = store.rooms.filter((room) => room.status === 'occupied');
  const [selectedRoom, setRoomId] = useState(preselect);
  const roomId = selectedRoom ?? occupiedRooms[0]?.id ?? '';
  const [period, setPeriod] = useState(currentPeriod());
  const [dueDate, setDueDate] = useState(defaultDueDate);
  const [electricityOld, setElectricityOld] = useState('0');
  const [electricityNew, setElectricityNew] = useState('0');
  const [waterOld, setWaterOld] = useState('0');
  const [waterNew, setWaterNew] = useState('0');
  const [other, setOther] = useState('0');
  const [otherNote, setOtherNote] = useState('');
  const snapshot = JSON.stringify([roomId, period, dueDate, electricityOld, electricityNew, waterOld, waterNew, other, otherNote]);
  const [initial] = useState(snapshot);
  const { markSaved } = useUnsavedChanges(snapshot !== initial, saving);

  const room = store.roomById(roomId);
  const billing = useFinanceReport<RoomRentalContext & { contract?: Contract | null; activation?: ContractActivation }>(
    '/rooms/' + encodeURIComponent(roomId) + '/invoice-context', room && store.userRole === 'host' ? store.currentUser?.id : undefined);
  const contract = backendUrl ? billing.data?.contract : room ? store.activeContractForRoom(room.id) : undefined;
  const activation = billing.data?.activation;
  const rental = billing.data?.rental;
  const rentalMode = features?.roomRentalBilling || billing.data?.rental !== undefined;
  const source = rental ?? contract;
  const end = rental?.billingThrough ?? contract?.endDate;
  const canInvoice = rentalMode ? !!rental && billing.data?.canInvoice === true : !!contract && (!backendUrl || activation?.canInvoice === true);
  const tenant = source ? store.tenantById(source.tenantId) : undefined;
  const promotion = includesPromotionPeriod(source?.promotion, period) ? source.promotion : undefined;
  const rent = promotion ? Number(promotion.originalRent) - Number(promotion.discountAmount) : Number(source?.monthlyRent ?? room?.price ?? 0);

  const draft = {
    rent,
    electricityOld: Number(electricityOld) || 0,
    electricityNew: Number(electricityNew) || 0,
    waterOld: Number(waterOld) || 0,
    waterNew: Number(waterNew) || 0,
    other: Number(other) || 0,
  };

  const total = calcInvoiceTotal(draft, room?.electricityRate ?? 0, room?.waterRate ?? 0);
  const electricity = Math.max(0, draft.electricityNew - draft.electricityOld) * (room?.electricityRate ?? 0);
  const water = Math.max(0, draft.waterNew - draft.waterOld) * (room?.waterRate ?? 0);

  if (store.userRole !== 'host') return <Text style={{padding:24}}>Chỉ chủ trọ được truy cập mục này.</Text>;
  if (saved) return <ViewInvoiceSuccess />;

  function submit() {
    setError('');
    void save(async () => {
      if (!room || !source || !canInvoice) throw new Error(billing.data?.message || activation?.message || 'Hãy chọn phòng có hồ sơ đủ điều kiện lập hóa đơn.');
      const month = period.trim(), due = dueDate.trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Nhập kỳ hóa đơn theo dạng YYYY-MM.');
      if (month < source.startDate.slice(0, 7) || (end && month > end.slice(0, 7))) {
        throw new Error('Kỳ hóa đơn phải nằm trong thời gian thuê đã xác nhận.');
      }
      const parsedDue = new Date(due + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || !Number.isFinite(parsedDue.getTime()) || parsedDue.toISOString().slice(0, 10) !== due) {
        throw new Error('Nhập hạn thanh toán là ngày hợp lệ theo dạng YYYY-MM-DD.');
      }
      const meters = [electricityOld, electricityNew, waterOld, waterNew];
      if (meters.some(value => !/^\d{1,11}(\.\d{1,3})?$/.test(value.trim()))) {
        throw new Error('Chỉ số điện nước phải là số không âm, tối đa 3 chữ số thập phân.');
      }
      if (draft.electricityNew < draft.electricityOld || draft.waterNew < draft.waterOld) {
        throw new Error('Chỉ số mới không được nhỏ hơn chỉ số cũ.');
      }
      if (!/^\d{1,16}(\.\d{1,2})?$/.test(other.trim())) throw new Error('Nhập khoản khác là số tiền không âm, tối đa 2 chữ số thập phân.');
      if (otherNote.length > 1000) throw new Error('Ghi chú khoản khác tối đa 1.000 ký tự.');
      const retrySafe = features?.invoiceRetrySafe === true;
      if (!retrySafe && store.invoices.some(invoice => invoice.roomId === room.id && invoice.period === month)) {
        throw new Error('Phòng đã có hóa đơn trong kỳ này.');
      }
      await store.addInvoice({
        ...draft, roomId: room.id, tenantId: source.tenantId, period: month, dueDate: due, otherNote, status: 'unpaid',
      }, retrySafe, contract?.id, rental?.id);
      markSaved();
      setSaved(true);
    });
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <FieldLabel>Chọn phòng đang thuê</FieldLabel>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {occupiedRooms.map((item) => {
            const active = item.id === roomId;
            return (
              <Pressable
                key={item.id}
                disabled={saving}
                onPress={() => setRoomId(item.id)}
                style={[styles.chip, { borderColor: border, backgroundColor: active ? tint : card }]}>
                <Text style={{ color: active ? '#fff' : text, fontWeight: '700' }}>{item.code}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        {source ? (
          <Text style={{ color: muted, marginBottom: 8 }}>
            {rental?.payerName ?? tenant?.fullName ?? 'Người thanh toán'} · Tiền phòng {formatVnd(draft.rent)}
          </Text>
        ) : !backendUrl || !room ? <Text style={{ color: muted }}>Hãy chọn phòng có hợp đồng đang hiệu lực.</Text> : null}
        {billing.loading && <Text>Đang kiểm tra hồ sơ lập hóa đơn…</Text>}
        {billing.error && <Card><Text accessibilityRole="alert">{billing.error}</Text>
          <PrimaryButton title="Thử lại" tone="ghost" onPress={billing.reload} /></Card>}
        {rentalMode && room && billing.data?.message && !canInvoice ? <Card><Text>{billing.data.message}</Text>
          {(!rental || rental.payerDeparted) && <PrimaryButton title="Mở hồ sơ thuê phòng" tone="ghost" onPress={() => router.push({ pathname: '/rental/[id]', params: { id: room.id } })} />}</Card> : null}
        {!rentalMode && activation && !canInvoice && <Card><Text>{activation.message}
          {activation.code === 'FUTURE' && activation.startDate ? ' · ' + formatDate(activation.startDate) : ''}</Text>
          <PrimaryButton title="Mở mục Hợp đồng" tone="ghost" onPress={() => router.navigate('/contracts')} /></Card>}

        <FieldLabel>Kỳ thanh toán (YYYY-MM)</FieldLabel>
        <TextInput value={period} onChangeText={setPeriod} style={input(card, border, text)} />
        {promotion && <Text>{promotion.title} · Giảm {formatVnd(Number(promotion.discountAmount))} tiền thuê trong kỳ này.</Text>}
        <FieldLabel>Hạn thanh toán (YYYY-MM-DD)</FieldLabel>
        <TextInput value={dueDate} onChangeText={setDueDate} placeholder="2026-11-05" style={input(card, border, text)} />
        <Text style={{ color: muted, marginBottom: 10 }}>Khi hóa đơn quá hạn đủ 30 ngày, chủ trọ sẽ nhận cảnh báo để kiểm tra và quyết định cách xử lý.</Text>
        <FieldLabel>Số điện cũ / mới</FieldLabel>
        <TextInput value={electricityOld} onChangeText={setElectricityOld} keyboardType="number-pad" style={input(card, border, text)} />
        <TextInput value={electricityNew} onChangeText={setElectricityNew} keyboardType="number-pad" style={input(card, border, text)} />
        <FieldLabel>Số nước cũ / mới</FieldLabel>
        <TextInput value={waterOld} onChangeText={setWaterOld} keyboardType="number-pad" style={input(card, border, text)} />
        <TextInput value={waterNew} onChangeText={setWaterNew} keyboardType="number-pad" style={input(card, border, text)} />
        <FieldLabel>Khoản khác</FieldLabel>
        <TextInput value={other} onChangeText={setOther} keyboardType="number-pad" style={input(card, border, text)} />
        <TextInput
          value={otherNote}
          onChangeText={setOtherNote}
          placeholder="Internet, gửi xe..."
          maxLength={1000}
          placeholderTextColor={muted}
          style={input(card, border, text)}
        />

        <Card>
          <Text>Tiền phòng · {formatVnd(draft.rent)}</Text>
          <Text>Tiền điện · {formatVnd(electricity)}</Text>
          <Text>Tiền nước · {formatVnd(water)}</Text>
          <Text>Khoản khác · {formatVnd(draft.other)}</Text>
          <Text style={styles.total}>{formatVnd(total)}</Text>
          <Text style={{ color: muted }}>Tổng dự kiến</Text>
        </Card>

        {!!error && <Text accessibilityRole="alert">{error}</Text>}
        <PrimaryButton
          title={saving ? 'Đang lưu…' : 'Lưu hóa đơn chưa thu'}
          disabled={saving || !canInvoice}
          onPress={submit}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ViewInvoiceSuccess() {
  return <ScrollView contentContainerStyle={styles.container}>
    <Card>
      <Text accessibilityLiveRegion="polite">Hóa đơn đã được lưu và có thể xem trong danh sách hóa đơn.</Text>
      <PrimaryButton title="Về danh sách hóa đơn" onPress={() => backOrReplace('/invoices')} />
    </Card>
  </ScrollView>;
}

function input(backgroundColor: string, borderColor: string, color: string) {
  return {
    backgroundColor,
    borderColor,
    color,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    marginBottom: 12,
  };
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 40,
  },
  chips: {
    gap: 8,
    paddingBottom: 12,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  total: {
    fontSize: 24,
    fontWeight: '800',
  },
});
