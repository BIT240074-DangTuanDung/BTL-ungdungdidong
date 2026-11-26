import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { request } from '@/lib/backend';
import { validDay } from '@/lib/contract-terms';
import { formatDate } from '@/lib/format';
import { createId } from '@/lib/ids';
import { useFinanceReport } from '@/hooks/useFinanceReport';
import { useSaveAction } from '@/hooks/useSaveAction';
import { Text, TextInput, useThemeColor } from './Themed';
import { Card, FieldLabel, PrimaryButton } from './ui';
import { hub } from './RoomHub';

const categories = { OPERATING: 'Vận hành', REPAIR: 'Sửa chữa', OTHER: 'Chi phí khác' } as const;
type Category = keyof typeof categories;
type Repair = { id: string; description: string };
export type Expense = {
  id: string; version: number; title: string; amount: string; spentOn: string; category: Category; note: string;
  propertyId: string; roomId: string | null; repairRequestId: string | null;
  property: { name: string }; room: { code: string } | null; repairRequest: Repair | null;
};
type Property = { id: string; name: string };
type Room = { id: string; propertyId?: string; code: string };
const endpoint = '/landlord/finance/expenses';
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

export function formatFinanceMoney(value: string) {
  const [whole, fraction] = value.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (fraction && /[1-9]/.test(fraction) ? ',' + fraction : '') + ' ₫';
}

type ManagerProps = {
  accountId: string | undefined; entries: Expense[]; loading: boolean; failed: boolean;
  properties: Property[]; rooms: Room[]; propertyId: string; roomId: string; onChanged: () => void;
};

export function OperatingExpenses({ accountId, entries, loading, failed, properties, rooms, propertyId, roomId, onChanged }: ManagerProps) {
  const [form, setForm] = useState<Expense | 'new'>();
  const [pendingDelete, setPendingDelete] = useState<Expense>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const { saving, save } = useSaveAction(setError);
  function saved(message: string) {
    setForm(undefined);
    setPendingDelete(undefined);
    setNotice(message);
    onChanged();
  }

  function remove(row: Expense) {
    setError('');
    void save(async () => {
      await request(endpoint + '/' + encodeURIComponent(row.id), 'DELETE', { version: row.version, confirmed: true });
      saved('Đã xóa khoản chi.');
    });
  }

  if (form) {
    return <ExpenseForm key={form === 'new' ? form : form.id} entry={form === 'new' ? undefined : form}
      accountId={accountId} properties={properties} rooms={rooms} defaultProperty={propertyId} defaultRoom={roomId}
      onClose={() => setForm(undefined)} onSaved={() => saved('Đã lưu khoản chi.')} />;
  }

  return <>
    <PrimaryButton title="Thêm khoản chi" disabled={!properties.length || saving || !!pendingDelete} onPress={() => {
      setNotice(''); setError(''); setForm('new');
    }} />
    {!properties.length && <Text>Hãy tạo khu trọ trước khi ghi nhận khoản chi.</Text>}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    {pendingDelete && <Card>
      <Text style={hub.section}>Xác nhận xóa khoản chi</Text>
      <Text>{pendingDelete.title} · {formatFinanceMoney(pendingDelete.amount)}</Text>
      <Text>Khoản chi sẽ được loại khỏi báo cáo thu chi.</Text>
      <PrimaryButton title={saving ? 'Đang xóa…' : 'Xác nhận xóa'} tone="danger" disabled={saving} onPress={() => remove(pendingDelete)} />
      <PrimaryButton title="Hủy" tone="ghost" disabled={saving} onPress={() => { setPendingDelete(undefined); setError(''); }} />
    </Card>}
    {loading ? <Text>Đang tải khoản chi…</Text> : !failed && !entries.length ? <Text>Chưa có khoản chi trong khoảng đã chọn.</Text> : null}
    {entries.map(row => <Card key={row.id}>
      <Text style={hub.section}>{row.title} · {formatFinanceMoney(row.amount)}</Text>
      <Text>{formatDate(row.spentOn)} · {categories[row.category]} · {row.property.name}{row.room ? ' · Phòng ' + row.room.code : ''}</Text>
      {row.note ? <Text>{row.note}</Text> : null}
      {row.repairRequest ? <Text numberOfLines={2}>Yêu cầu sửa chữa · {row.repairRequest.description}</Text> : null}
      <View style={styles.actions}>
        <PrimaryButton title="Sửa khoản chi" tone="ghost" disabled={saving || !!pendingDelete} onPress={() => {
          setNotice(''); setError(''); setForm(row);
        }} />
        <PrimaryButton title="Xóa khoản chi" tone="danger" disabled={saving || !!pendingDelete}
          onPress={() => { setNotice(''); setError(''); setPendingDelete(row); }} />
      </View>
    </Card>)}
  </>;
}

type FormProps = {
  accountId: string | undefined; properties: Property[]; rooms: Room[]; defaultProperty: string; defaultRoom: string;
  entry?: Expense; onClose: () => void; onSaved: () => void;
};
function ExpenseForm({ accountId, properties, rooms, defaultProperty, defaultRoom, entry, onClose, onSaved }: FormProps) {
  const [title, setTitle] = useState(entry?.title ?? '');
  const [amount, setAmount] = useState(entry?.amount ?? '');
  const [spentOn, setDate] = useState(entry?.spentOn ?? today());
  const [category, setCategory] = useState<Category>(entry?.category ?? 'OPERATING');
  const [propertyId, setProperty] = useState(entry?.propertyId ?? (defaultProperty || properties[0]?.id || ''));
  const [roomId, setRoom] = useState(entry?.roomId ?? (entry ? '' : defaultRoom));
  const [repair, setRepair] = useState<Repair | null>(entry?.repairRequest ?? null);
  const [note, setNote] = useState(entry?.note ?? '');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [requestKey] = useState(() => createId('expense'));
  const { saving, save } = useSaveAction(setError);
  const showRepairs = !!roomId && category === 'REPAIR';
  const repairs = useFinanceReport<{ items: Repair[]; hasMore: boolean }>(
    '/landlord/finance/expense-repairs?roomId=' + encodeURIComponent(roomId) + '&page=' + page,
    showRepairs ? accountId : undefined);
  const borderColor = useThemeColor({}, 'border');

  function chooseRoom(id: string) {
    setRoom(id);
    setRepair(null);
    setPage(1);
  }

  function submit() {
    setError('');
    void save(async () => {
      const value = amount.trim().replace(',', '.');
      if (!title.trim() || !propertyId) throw new Error('Nhập tên khoản chi và chọn khu trọ.');
      if (!/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) throw new Error('Nhập số tiền lớn hơn 0, tối đa hai chữ số thập phân.');
      const day = spentOn.trim();
      if (!validDay(day) || day > today()) throw new Error('Nhập ngày chi hợp lệ theo dạng YYYY-MM-DD, từ hôm nay trở về trước.');
      const body = { title: title.trim(), amount: value, spentOn: day, category,
        propertyId, roomId: roomId || null, repairRequestId: repair?.id ?? null, note };
      if (entry) await request(endpoint + '/' + encodeURIComponent(entry.id), 'PATCH', { ...body, version: entry.version });
      else await request(endpoint, 'POST', { ...body, requestKey });
      onSaved();
    });
  }

  return <Card>
    <Text style={hub.section}>{entry ? 'Sửa khoản chi' : 'Thêm khoản chi'}</Text>
    <FieldLabel>Tên khoản chi</FieldLabel>
    <TextInput accessibilityLabel="Tên khoản chi" style={[styles.input, { borderColor }]} maxLength={160} value={title} onChangeText={setTitle} editable={!saving} />
    <FieldLabel>Số tiền (đồng)</FieldLabel>
    <TextInput accessibilityLabel="Số tiền" style={[styles.input, { borderColor }]} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} editable={!saving} />
    <FieldLabel>Ngày chi (YYYY-MM-DD)</FieldLabel>
    <TextInput accessibilityLabel="Ngày chi" style={[styles.input, { borderColor }]} maxLength={10} value={spentOn} onChangeText={setDate} editable={!saving} />
    <FieldLabel>Loại chi phí</FieldLabel>
    <View style={styles.actions}>{(Object.entries(categories) as [Category, string][]).map(([key, label]) =>
      <PrimaryButton key={key} title={label} tone={category === key ? 'primary' : 'ghost'} disabled={saving} onPress={() => {
        setCategory(key);
        if (key !== 'REPAIR') setRepair(null);
      }} />)}</View>
    <FieldLabel>Khu trọ</FieldLabel>
    <ScrollView horizontal contentContainerStyle={styles.options}>{properties.map(item =>
      <PrimaryButton key={item.id} title={item.name} tone={item.id === propertyId ? 'primary' : 'ghost'} disabled={saving}
        onPress={() => { if (item.id !== propertyId) { setProperty(item.id); chooseRoom(''); } }} />)}</ScrollView>
    <FieldLabel>Phòng liên quan (tùy chọn)</FieldLabel>
    <ScrollView horizontal contentContainerStyle={styles.options}>
      <PrimaryButton title="Chi phí chung của khu trọ" tone={!roomId ? 'primary' : 'ghost'} disabled={saving} onPress={() => chooseRoom('')} />
      {rooms.filter(item => item.propertyId === propertyId).map(item =>
        <PrimaryButton key={item.id} title={'Phòng ' + item.code} tone={item.id === roomId ? 'primary' : 'ghost'}
          disabled={saving} onPress={() => chooseRoom(item.id)} />)}
    </ScrollView>
    {showRepairs && <>
      <FieldLabel>Yêu cầu sửa chữa (tùy chọn)</FieldLabel>
      {repair ? <Text numberOfLines={2}>{repair.description}</Text> : null}
      <PrimaryButton title="Không liên kết yêu cầu" tone="ghost" disabled={saving} onPress={() => setRepair(null)} />
      {repairs.loading ? <Text>Đang tải yêu cầu…</Text> : null}
      {repairs.error ? <PrimaryButton title="Thử tải lại yêu cầu sửa chữa" tone="ghost" onPress={repairs.reload} /> : null}
      {repairs.data?.items.map(item => <PrimaryButton key={item.id} title={item.description.trim().slice(0, 90) || 'Yêu cầu sửa chữa'}
        tone={repair?.id === item.id ? 'primary' : 'ghost'} disabled={saving} onPress={() => setRepair(item)} />)}
      {page > 1 || repairs.data?.hasMore ? <View style={styles.actions}>
        <PrimaryButton title="Yêu cầu trang trước" tone="ghost" disabled={saving || repairs.loading || page === 1} onPress={() => setPage(page - 1)} />
        <PrimaryButton title="Yêu cầu trang sau" tone="ghost" disabled={saving || repairs.loading || !repairs.data?.hasMore} onPress={() => setPage(page + 1)} />
      </View> : null}
    </>}
    <FieldLabel>Ghi chú</FieldLabel>
    <TextInput accessibilityLabel="Ghi chú" style={[styles.input, { borderColor }]} maxLength={1000} multiline value={note} onChangeText={setNote} editable={!saving} />
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    <PrimaryButton title={saving ? 'Đang lưu…' : 'Lưu khoản chi'} disabled={saving} onPress={submit} />
    <PrimaryButton title="Hủy" tone="ghost" disabled={saving} onPress={onClose} />
  </Card>;
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  options: { gap: 8 },
});
