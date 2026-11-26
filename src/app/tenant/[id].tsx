import { actionAlert } from '@/lib/action-feedback';
import { ContractSigningLink } from '@/components/ContractSigningPanel';
import {
  router,
  useLocalSearchParams } from 'expo-router';
import { Linking,
  ScrollView,
  StyleSheet,
  } from 'react-native';
import { useState } from 'react';

import { Text,
  View,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { TenantStaySummary, tenantOverviews } from '@/components/TenantStaySummary';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { useSaveAction } from '@/hooks/useSaveAction';
import { formatPeriod, INVOICE_STATUS_LABEL } from '@/lib/format';

export default function TenantDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useRental();
  const tenant = store.tenantById(id);
  const muted = useThemeColor({}, 'muted');
  const [note, setNote] = useState<string | null>(null);
  const { saving, save } = useSaveAction();
  useUnsavedChanges(note !== null && note !== tenant?.note, saving);

  if (store.userRole !== 'host') return <Text style={{padding:24}}>Chỉ chủ trọ được truy cập mục này.</Text>;

  if (!tenant) {
    return (
      <View style={styles.container}>
        <Text accessibilityRole={store.dataError ? 'alert' : undefined}>{store.dataLoading ? 'Đang tải thông tin người thuê…'
          : store.dataError || 'Không tìm thấy người thuê trong phạm vi bạn quản lý.'}</Text>
        {!!store.dataError && <PrimaryButton title="Thử lại" onPress={() => void store.refresh().catch(() => {})} />}
      </View>
    );
  }

  const overview = tenantOverviews(store)(tenant);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.name}>{tenant.fullName}</Text>
      <Card>
        <Text>Điện thoại: {tenant.phone}</Text>
        <Text>Ghi chú riêng của bạn</Text>
        <TextInput value={note ?? tenant.note} onChangeText={setNote} multiline maxLength={2000} accessibilityLabel="Ghi chú riêng về khách thuê" style={{ borderWidth: 1, borderColor: '#BCCDE0', color: muted, borderRadius: 8, padding: 12 }} />
        <PrimaryButton title={saving ? 'Đang lưu…' : 'Lưu ghi chú'} disabled={saving || note === null} onPress={() => void save(async () => {
          await store.updateTenant(tenant.id, { note: note ?? '' });
          setNote(null);
          actionAlert('Đã lưu ghi chú');
        })} />
        {tenant.phone ? <PrimaryButton title="Gọi điện" onPress={() => void Linking.openURL(`tel:${tenant.phone}`).catch(() => actionAlert('Không thể mở cuộc gọi'))} /> : null}
      </Card>
      <Card>
        <Text style={styles.section}>Lưu trú và thanh toán</Text>
        <TenantStaySummary overview={overview} />
        {overview.contract && <PrimaryButton title="Xem hợp đồng" tone="ghost"
          onPress={() => router.push({ pathname: '/contract/[id]', params: { id: overview.contract!.id } })} />}
        {overview.contract && <ContractSigningLink contractId={overview.contract.id} actorId={store.currentUser?.id} />}
        {overview.openInvoices.length > 0 && <Text style={styles.section}>Hóa đơn chưa thanh toán</Text>}
        {overview.openInvoices.map(invoice => <PrimaryButton key={invoice.id}
          title={`${formatPeriod(invoice.period)} · ${INVOICE_STATUS_LABEL[invoice.status]}`}
          tone="ghost" onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: invoice.id } })} />)}
        {overview.invoice && overview.openInvoices.length === 0 && <PrimaryButton title="Xem hóa đơn gần nhất" tone="ghost"
          onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: overview.invoice!.id } })} />}
        {overview.roomId ? (
          <PrimaryButton
            title="Mở phòng"
            tone="ghost"
            onPress={() => router.navigate({ pathname: '/room/[id]', params: { id: overview.roomId! } })}
          />
        ) : null}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
  },
  section: {
    fontSize: 16,
    fontWeight: '800',
  },
});
